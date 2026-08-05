import GLib from "gi://GLib";
import Meta from "gi://Meta";
import * as Main from "resource:///org/gnome/shell/ui/main.js";

import { runPhasedRestore } from "./restore-engine.js";

const RESTORE_SETTLE_DELAY_MS = 150;
const RESTORE_VERIFY_DELAY_MS = 150;
const RESTORE_TOLERANCE_PX = 16;
const RESTORE_DEBUG_FLAG_PATH = GLib.build_filenamev([
    GLib.get_user_config_dir(),
    "apps-layout",
    "debug-restore",
]);

function getWindowActors() {
    return global.get_window_actors();
}

function getMetaWindow(actor) {
    return actor.meta_window;
}

function getFrameRect(window) {
    const frame = window.get_frame_rect();
    return {
        x: frame.x,
        y: frame.y,
        width: frame.width,
        height: frame.height,
    };
}

function getWorkspaceIndex(window) {
    const workspace = window.get_workspace();
    return workspace ? workspace.index() : -1;
}

function getWindowInfo(window) {
    const appClass = window.get_wm_class();
    if (!appClass) {
        return null;
    }

    return {
        id: window.get_id(),
        appClass,
        title: window.get_title() ?? "",
        rect: getFrameRect(window),
        maximizeHorizontally: Boolean(window.maximized_horizontally),
        maximizeVertically: Boolean(window.maximized_vertically),
        workspace: getWorkspaceIndex(window),
        monitor: window.get_monitor(),
        hasFocus: window.has_focus(),
    };
}

function getRestoreState(window) {
    const info = getWindowInfo(window);
    if (!info) {
        return null;
    }

    return {
        id: info.id,
        appClass: info.appClass,
        title: info.title,
        rect: info.rect,
        maximizeHorizontally: info.maximizeHorizontally,
        maximizeVertically: info.maximizeVertically,
        workspace: info.workspace,
        monitor: info.monitor,
    };
}

function getLayoutEntry(info) {
    return {
        rect: info.rect,
        maximizeHorizontally: info.maximizeHorizontally,
        maximizeVertically: info.maximizeVertically,
        workspace: info.workspace,
        monitor: info.monitor,
    };
}

function getFocusedWindow() {
    const display = global.display;
    const focusedWindow = typeof display.get_focus_window === "function"
        ? display.get_focus_window()
        : display.focus_window;

    if (focusedWindow && !focusedWindow.skip_taskbar) {
        return focusedWindow;
    }

    for (const actor of getWindowActors()) {
        const window = getMetaWindow(actor);
        if (window && !window.skip_taskbar && window.has_focus()) {
            return window;
        }
    }

    return null;
}

function isRestoreDebugEnabled() {
    return GLib.file_test(RESTORE_DEBUG_FLAG_PATH, GLib.FileTest.EXISTS);
}

function createRestoreId() {
    return `restore-${GLib.get_real_time()}`;
}

function logRestoreEvent(event) {
    console.log(`Apps Layout restore ${event.restoreId} ${event.phase} ${JSON.stringify(event)}`);
}

function notifyRestoreMismatch({ restoreId, mismatches }) {
    Main.notify(
        "Apps Layout",
        `Restore mismatch detected for ${mismatches.length} window(s). ID: ${restoreId}. Run: journalctl /usr/bin/gnome-shell --since "10 minutes ago" | grep "${restoreId}"`,
    );
}

function scheduleRestorePhase(delayMs, callback) {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
        try {
            callback();
        } catch (error) {
            logError(error, "Apps Layout scheduled restore phase failed");
        }

        return GLib.SOURCE_REMOVE;
    });
}

function runWindowOperation(window, description, operation) {
    try {
        operation();
    } catch (error) {
        logError(error, `Apps Layout failed to ${description}`);
    }
}

export function captureCurrentLayout() {
    const grouped = new Map();

    for (const actor of getWindowActors()) {
        const window = getMetaWindow(actor);
        if (!window || window.skip_taskbar) {
            continue;
        }

        const info = getWindowInfo(window);
        if (!info) {
            continue;
        }

        const appWindows = grouped.get(info.appClass) ?? [];
        appWindows.push(info);
        grouped.set(info.appClass, appWindows);
    }

    const layout = {};
    for (const [appClass, windows] of grouped.entries()) {
        const selected = windows.find(window => window.hasFocus) ?? windows[0];
        if (!selected) {
            continue;
        }

        layout[appClass] = getLayoutEntry(selected);
    }

    return layout;
}

export function captureFocusedWindow() {
    const window = getFocusedWindow();
    if (!window) {
        throw new Error("No focused window is available to capture.");
    }

    const info = getWindowInfo(window);
    if (!info) {
        throw new Error("The focused window has no application class and cannot be captured.");
    }

    return {
        appClass: info.appClass,
        entry: getLayoutEntry(info),
    };
}

export function restoreLayout(layout) {
    const matches = [];

    for (const actor of getWindowActors()) {
        const window = getMetaWindow(actor);
        if (!window || window.skip_taskbar) {
            continue;
        }

        const appClass = window.get_wm_class();
        if (!appClass) {
            continue;
        }

        const entry = layout[appClass];
        if (entry) {
            matches.push({ window, entry });
        }
    }

    if (matches.length === 0) {
        return;
    }

    const debug = isRestoreDebugEnabled();

    return runPhasedRestore({
        matches: matches.map((match) => ({
            ...match,
            appClass: match.window.get_wm_class() ?? "unknown",
        })),
        captureState: (window) => getRestoreState(window),
        clearMaximize: (window) => runWindowOperation(window, "clear maximize flags during restore", () => {
            clearMaximizeFlags(window);
        }),
        moveToTarget: (window, entry) => runWindowOperation(window, "move a window to its saved monitor or workspace", () => {
            relocateWindow(window, entry);
        }),
        applyGeometry: (window, entry) => runWindowOperation(window, "apply saved window geometry", () => {
            applyWindowGeometry(window, entry);
        }),
        applyMaximize: (window, entry) => runWindowOperation(window, "apply maximize flags after restore", () => {
            applyMaximizeFlags(window, entry);
        }),
        schedule: scheduleRestorePhase,
        logEvent: (event) => logRestoreEvent({
            debug,
            ...event,
        }),
        notifyMismatch: notifyRestoreMismatch,
        createRestoreId,
        debug,
        settleDelayMs: RESTORE_SETTLE_DELAY_MS,
        verifyDelayMs: RESTORE_VERIFY_DELAY_MS,
        tolerancePx: RESTORE_TOLERANCE_PX,
    });
}

function relocateWindow(window, entry) {
    if (entry.monitor >= 0 && typeof window.move_to_monitor === "function" && window.get_monitor() !== entry.monitor) {
        window.move_to_monitor(entry.monitor);
    }

    if (entry.workspace >= 0 && getWorkspaceIndex(window) !== entry.workspace) {
        window.change_workspace_by_index(entry.workspace, false);
    }
}

function applyWindowGeometry(window, entry) {
    const { x, y, width, height } = entry.rect;
    window.move_resize_frame(true, x, y, width, height);
}

function clearMaximizeFlags(window) {
    if (typeof window.get_maximize_flags === "function") {
        if (window.get_maximize_flags()) {
            window.set_unmaximize_flags(Meta.MaximizeFlags.BOTH);
        }
        return;
    }

    if (window.get_maximized && window.get_maximized()) {
        window.unmaximize(Meta.MaximizeFlags.BOTH);
        return;
    }

    if (window.maximized_horizontally || window.maximized_vertically) {
        window.unmaximize(Meta.MaximizeFlags.BOTH);
    }
}

function applyMaximizeFlags(window, entry) {
    setMaximizeFlag(window, Meta.MaximizeFlags.HORIZONTAL, entry.maximizeHorizontally);
    setMaximizeFlag(window, Meta.MaximizeFlags.VERTICAL, entry.maximizeVertically);
}

function setMaximizeFlag(window, flag, enabled) {
    if (typeof window.get_maximize_flags === "function") {
        if (enabled) {
            window.set_maximize_flags(flag);
        } else {
            window.set_unmaximize_flags(flag);
        }
        return;
    }

    if (enabled) {
        window.maximize(flag);
    } else {
        window.unmaximize(flag);
    }
}
