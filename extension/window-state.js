import GLib from "gi://GLib";
import Meta from "gi://Meta";
import * as Main from "resource:///org/gnome/shell/ui/main.js";

import { runRestore } from "./restore-engine.js";

const RESTORE_POLL_INTERVAL_MS = 20;
const RESTORE_STEP_TIMEOUT_MS = 1500;
const RESTORE_UNMAXIMIZE_TIMEOUT_MS = 500;
const RESTORE_VERIFY_DELAY_MS = 100;
const RESTORE_TOLERANCE_PX = 16;
const RESTORE_DEBUG_FLAG_PATH = GLib.build_filenamev([
    GLib.get_user_config_dir(),
    "apps-layout",
    "debug-restore",
]);

let activeRestore = null;

function getWindowActors() {
    return global.get_window_actors();
}

function getMetaWindow(actor) {
    return actor.meta_window;
}

/**
 * Only top-level application windows are part of a layout. Dialogs and other
 * windows with a parent follow their parent and are left alone.
 */
function isLayoutWindow(window) {
    return Boolean(
        window &&
        !window.skip_taskbar &&
        window.get_window_type() === Meta.WindowType.NORMAL &&
        !window.get_transient_for(),
    );
}

function listLayoutWindows() {
    return getWindowActors()
        .map((actor) => getMetaWindow(actor))
        .filter((window) => isLayoutWindow(window));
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
    if (window.is_on_all_workspaces()) {
        return -1;
    }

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
        fullscreen: window.is_fullscreen(),
        workspace: getWorkspaceIndex(window),
        monitor: window.get_monitor(),
    };
}

function getLayoutEntry(info) {
    return {
        rect: info.rect,
        maximizeHorizontally: info.maximizeHorizontally,
        maximizeVertically: info.maximizeVertically,
        fullscreen: info.fullscreen,
        workspace: info.workspace,
        monitor: info.monitor,
    };
}

function getFocusedWindow() {
    const display = global.display;
    const focusedWindow = typeof display.get_focus_window === "function"
        ? display.get_focus_window()
        : display.focus_window;

    if (!focusedWindow) {
        return null;
    }

    // A focused dialog stands for the application window it belongs to.
    return focusedWindow.find_root_ancestor() ?? focusedWindow;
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
    const appClasses = [...new Set(mismatches.map((mismatch) => mismatch.appClass))].join(", ");
    Main.notify(
        "Apps Layout",
        `Restore mismatch detected for ${mismatches.length} window(s): ${appClasses}. ID: ${restoreId}. Run: journalctl /usr/bin/gnome-shell --since "10 minutes ago" | grep "${restoreId}"`,
    );
}

function runWindowOperation(description, operation) {
    try {
        operation();
    } catch (error) {
        logError(error, `Apps Layout failed to ${description}`);
    }
}

class RestoreSession {
    constructor() {
        this.cancelled = false;
        this._timeouts = new Map();
        this._signals = [];
        this._closedWindows = new Set();
    }

    sleep(delayMs) {
        return new Promise((resolve) => {
            if (this.cancelled) {
                resolve();
                return;
            }

            const sourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
                this._timeouts.delete(sourceId);
                resolve();
                return GLib.SOURCE_REMOVE;
            });
            this._timeouts.set(sourceId, resolve);
        });
    }

    trackWindow(window) {
        const signalId = window.connect("unmanaged", () => this._closedWindows.add(window));
        this._signals.push({ window, signalId });
    }

    isClosed(window) {
        return this._closedWindows.has(window);
    }

    cancel() {
        this.cancelled = true;
        // Resolve pending sleeps so the restore unwinds instead of hanging.
        for (const [sourceId, resolve] of this._timeouts) {
            GLib.source_remove(sourceId);
            resolve();
        }
        this._timeouts.clear();
    }

    dispose() {
        for (const { window, signalId } of this._signals) {
            window.disconnect(signalId);
        }
        this._signals = [];
    }
}

export function cancelRestore() {
    if (activeRestore) {
        activeRestore.cancel();
        activeRestore = null;
    }
}

export function captureCurrentLayout() {
    // Most recently used first, so each app is captured from the window the
    // user touched last.
    const windows = listLayoutWindows()
        .sort((left, right) => right.get_user_time() - left.get_user_time());

    const layout = {};
    for (const window of windows) {
        const info = getWindowInfo(window);
        if (info && !(info.appClass in layout)) {
            layout[info.appClass] = getLayoutEntry(info);
        }
    }

    if (Object.keys(layout).length === 0) {
        throw new Error("No application windows are open to capture.");
    }

    return layout;
}

export function captureFocusedWindow() {
    const window = getFocusedWindow();
    if (!isLayoutWindow(window)) {
        throw new Error("No focused application window is available to capture.");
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

export function getOpenAppClasses() {
    const appClasses = new Set();
    for (const window of listLayoutWindows()) {
        const appClass = window.get_wm_class();
        if (appClass) {
            appClasses.add(appClass);
        }
    }
    return appClasses;
}

export function restoreLayout(layout) {
    const matches = [];

    for (const window of listLayoutWindows()) {
        const appClass = window.get_wm_class();
        if (!appClass || !Object.hasOwn(layout, appClass)) {
            continue;
        }

        matches.push({ window, appClass, entry: layout[appClass] });
    }

    if (matches.length === 0) {
        throw new Error("None of the apps in this layout have an open window.");
    }

    cancelRestore();
    const session = new RestoreSession();
    activeRestore = session;
    for (const match of matches) {
        session.trackWindow(match.window);
    }

    const debug = isRestoreDebugEnabled();
    const isUsable = (window) => !session.cancelled && !session.isClosed(window);
    const operate = (description, operation) => (window, entry) => {
        if (isUsable(window)) {
            runWindowOperation(description, () => operation(window, entry));
        }
    };

    runRestore({
        matches,
        captureState: (window) => (session.isClosed(window) ? null : getWindowInfo(window)),
        clearMaximize: operate("clear maximize flags during restore", clearMaximizeFlags),
        clearFullscreen: operate("leave fullscreen during restore", (window) => window.unmake_fullscreen()),
        applyFullscreen: operate("make a window fullscreen", (window) => window.make_fullscreen()),
        moveToWorkspace: operate("move a window to its saved workspace", moveToWorkspace),
        moveToMonitor: operate("move a window to its saved monitor", moveToMonitor),
        applyGeometry: operate("apply saved window geometry", applyWindowGeometry),
        applyMaximize: operate("apply maximize flags after restore", applyMaximizeFlags),
        sleep: (delayMs) => session.sleep(delayMs),
        isCancelled: () => session.cancelled,
        logEvent: (event) => logRestoreEvent({ debug, ...event }),
        notifyMismatch: notifyRestoreMismatch,
        createRestoreId,
        debug,
        tolerancePx: RESTORE_TOLERANCE_PX,
        pollIntervalMs: RESTORE_POLL_INTERVAL_MS,
        stepTimeoutMs: RESTORE_STEP_TIMEOUT_MS,
        unmaximizeTimeoutMs: RESTORE_UNMAXIMIZE_TIMEOUT_MS,
        verifyDelayMs: RESTORE_VERIFY_DELAY_MS,
    })
        .catch((error) => logError(error, "Apps Layout restore failed"))
        .finally(() => {
            session.dispose();
            if (activeRestore === session) {
                activeRestore = null;
            }
        });
}

function ensureWorkspaceExists(index) {
    const workspaceManager = global.workspace_manager;
    if (index < workspaceManager.get_n_workspaces()) {
        return true;
    }

    // With a fixed number of workspaces, growing it would silently change the
    // user's setting, so only do it with dynamic workspaces.
    if (!Meta.prefs_get_dynamic_workspaces()) {
        return false;
    }

    while (workspaceManager.get_n_workspaces() <= index) {
        workspaceManager.append_new_workspace(false, global.get_current_time());
    }
    return true;
}

function moveToWorkspace(window, entry) {
    // -1 means the window was on all workspaces, either pinned by the user or
    // because it was on a secondary monitor. Leave its workspace alone.
    if (entry.workspace < 0 || getWorkspaceIndex(window) === entry.workspace) {
        return;
    }

    if (!ensureWorkspaceExists(entry.workspace)) {
        throw new Error(`Workspace ${entry.workspace + 1} does not exist`);
    }

    window.change_workspace_by_index(entry.workspace, false);
}

function moveToMonitor(window, entry) {
    if (entry.monitor >= 0 && entry.monitor < global.display.get_n_monitors()) {
        window.move_to_monitor(entry.monitor);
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
