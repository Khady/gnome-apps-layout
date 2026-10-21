import test from "node:test";
import assert from "node:assert/strict";

import { findRestoreMismatches, runRestore } from "../extension/restore-engine.js";

const MONITORS = [
    { x: 0, y: 0, width: 1000, height: 800 },
    { x: 1000, y: 0, width: 1000, height: 800 },
];

function monitorFor(rect) {
    const centerX = rect.x + rect.width / 2;
    return MONITORS.findIndex((monitor) => centerX >= monitor.x && centerX < monitor.x + monitor.width);
}

function isFullyMaximizedWindow(window) {
    return window.maximizeHorizontally && window.maximizeVertically;
}

/**
 * Mimics a Wayland client under Mutter: maximize flags flip immediately, but
 * the frame rect only changes once the client acks the configure, and
 * maximizing uses the monitor the window is on when it is requested.
 */
function createHarness({ latencyMs = 60 } = {}) {
    let now = 0;
    const pending = [];
    const operations = [];
    const logs = [];
    const notifications = [];

    const later = (apply) => pending.push({ at: now + latencyMs, apply });

    const leaveState = (window, savedRect) => {
        const rect = { ...(window.unplacedRect ?? savedRect) };
        window.placing = Boolean(window.unplacedRect);
        window.unplacedRect = null;
        later(() => {
            window.rect = rect;
            window.placing = false;
        });
    };

    const harness = {
        operations,
        logs,
        notifications,
        get now() {
            return now;
        },
        async sleep(delayMs) {
            now += delayMs;
            pending.sort((left, right) => left.at - right.at);
            while (pending.length > 0 && pending[0].at <= now) {
                pending.shift().apply();
            }
        },
        createWindow({
            rect,
            maximizeHorizontally = false,
            maximizeVertically = false,
            fullscreen = false,
            workspace = 0,
            savedRect = rect,
            savedFullscreenRect = savedRect,
            unplacedRect = null,
        }) {
            return {
                rect: { ...rect },
                savedRect: { ...savedRect },
                savedFullscreenRect: { ...savedFullscreenRect },
                maximizeHorizontally,
                maximizeVertically,
                fullscreen,
                workspace,
                closed: false,
                ignoreGeometry: null,
                // A window the app opened maximized or fullscreen has never
                // been placed. Mutter places it when it first leaves that
                // state, ignoring geometry requested in the meantime.
                unplacedRect: unplacedRect && { ...unplacedRect },
                placing: false,
                state() {
                    if (this.closed) {
                        return null;
                    }
                    return {
                        rect: { ...this.rect },
                        maximizeHorizontally: this.maximizeHorizontally,
                        maximizeVertically: this.maximizeVertically,
                        ...(this.fullscreen ? { fullscreen: true } : {}),
                        workspace: this.workspace,
                        monitor: monitorFor(this.rect),
                    };
                },
            };
        },
        restoreOptions(overrides = {}) {
            return {
                captureState: (window) => window.state(),
                moveToWorkspace(window, entry) {
                    operations.push("moveToWorkspace");
                    window.workspace = entry.workspace;
                },
                clearMaximize(window) {
                    operations.push("clearMaximize");
                    window.maximizeHorizontally = false;
                    window.maximizeVertically = false;
                    leaveState(window, window.savedRect);
                },
                clearFullscreen(window) {
                    operations.push("clearFullscreen");
                    window.fullscreen = false;
                    leaveState(window, window.savedFullscreenRect);
                },
                applyFullscreen(window) {
                    operations.push("applyFullscreen");
                    window.fullscreen = true;
                    const rect = { ...MONITORS[monitorFor(window.rect)] };
                    later(() => {
                        window.rect = rect;
                    });
                },
                moveToMonitor(window, entry) {
                    operations.push("moveToMonitor");
                    const from = MONITORS[monitorFor(window.rect)];
                    const to = MONITORS[entry.monitor];
                    const rect = window.fullscreen || isFullyMaximizedWindow(window)
                        ? { ...to }
                        : { ...window.rect, x: window.rect.x - from.x + to.x, y: window.rect.y - from.y + to.y };
                    later(() => {
                        window.rect = rect;
                    });
                },
                applyGeometry(window, entry) {
                    operations.push("applyGeometry");
                    if (window.placing) {
                        return;
                    }
                    const rect = window.ignoreGeometry ? window.ignoreGeometry(entry.rect) : { ...entry.rect };
                    later(() => {
                        window.rect = rect;
                    });
                },
                applyMaximize(window, entry) {
                    operations.push("applyMaximize");
                    window.maximizeHorizontally = entry.maximizeHorizontally;
                    window.maximizeVertically = entry.maximizeVertically;
                    const monitor = MONITORS[monitorFor(window.rect)];
                    const rect = { ...window.rect };
                    if (entry.maximizeHorizontally) {
                        rect.x = monitor.x;
                        rect.width = monitor.width;
                    }
                    if (entry.maximizeVertically) {
                        rect.y = monitor.y;
                        rect.height = monitor.height;
                    }
                    later(() => {
                        window.rect = rect;
                    });
                },
                sleep: (delayMs) => harness.sleep(delayMs),
                logEvent: (event) => logs.push(event),
                notifyMismatch: (payload) => notifications.push(payload),
                createRestoreId: () => "restore-test",
                tolerancePx: 0,
                pollIntervalMs: 10,
                stepTimeoutMs: 500,
                unmaximizeTimeoutMs: 200,
                verifyDelayMs: 50,
                ...overrides,
            };
        },
    };

    return harness;
}

test("runRestore waits for the new geometry to land before maximizing on the target monitor", async () => {
    const harness = createHarness();
    // Maximized on monitor 0, with a pre-maximize rect also on monitor 0.
    const window = harness.createWindow({
        rect: { ...MONITORS[0] },
        maximizeHorizontally: true,
        maximizeVertically: true,
        savedRect: { x: 100, y: 100, width: 400, height: 300 },
    });
    const target = {
        rect: { x: 1000, y: 100, width: 1000, height: 500 },
        maximizeHorizontally: true,
        maximizeVertically: false,
        workspace: 1,
        monitor: 1,
    };

    const result = await runRestore(harness.restoreOptions({
        matches: [{ appClass: "slack", entry: target, window }],
    }));

    assert.deepEqual(harness.operations, ["clearMaximize", "applyGeometry", "applyMaximize", "moveToWorkspace"]);
    assert.deepEqual(window.state(), target);
    assert.deepEqual(result.mismatches, []);
    assert.equal(harness.notifications.length, 0);
});

test("runRestore moves a maximized window between monitors without unmaximizing it", async () => {
    const harness = createHarness();
    const window = harness.createWindow({
        rect: { ...MONITORS[0] },
        maximizeHorizontally: true,
        maximizeVertically: true,
        savedRect: { x: 100, y: 100, width: 400, height: 300 },
    });
    const target = {
        rect: { ...MONITORS[1] },
        maximizeHorizontally: true,
        maximizeVertically: true,
        workspace: 0,
        monitor: 1,
    };

    const result = await runRestore(harness.restoreOptions({
        matches: [{ appClass: "brave-browser", entry: target, window }],
    }));

    assert.deepEqual(harness.operations, ["moveToMonitor", "moveToWorkspace"]);
    assert.deepEqual(window.state(), target);
    assert.deepEqual(result.mismatches, []);
});

test("runRestore logs every step in debug mode", async () => {
    const harness = createHarness();
    const window = harness.createWindow({ rect: { x: 0, y: 0, width: 400, height: 300 } });
    const target = {
        rect: { x: 1100, y: 0, width: 500, height: 800 },
        maximizeHorizontally: false,
        maximizeVertically: true,
        workspace: 0,
        monitor: 1,
    };

    await runRestore(harness.restoreOptions({
        matches: [{ appClass: "kitty", entry: target, window }],
        debug: true,
    }));

    assert.deepEqual(
        harness.logs.map((event) => (event.phase === "step" ? `step:${event.step}:${event.settled}` : event.phase)),
        ["before", "step:geometry:true", "step:maximize:true", "verified"],
    );
});

test("runRestore reports a mismatch when a window never reaches its target", async () => {
    const harness = createHarness();
    const window = harness.createWindow({ rect: { x: 0, y: 0, width: 400, height: 300 } });
    window.ignoreGeometry = (rect) => ({ ...rect, x: rect.x + 40 });
    const target = {
        rect: { x: 100, y: 200, width: 600, height: 500 },
        maximizeHorizontally: false,
        maximizeVertically: false,
        workspace: 0,
        monitor: 0,
    };

    await runRestore(harness.restoreOptions({
        matches: [{ appClass: "slack", entry: target, window }],
        tolerancePx: 8,
    }));

    // The step gave up after its timeout rather than verifying too early.
    assert.ok(harness.now >= 500);
    const unsettled = harness.logs.find((event) => event.phase === "step");
    assert.equal(unsettled.step, "geometry");
    assert.equal(unsettled.settled, false);

    assert.equal(harness.notifications.length, 1);
    assert.equal(harness.notifications[0].restoreId, "restore-test");
    assert.deepEqual(harness.notifications[0].mismatches[0].differences, {
        rect: {
            x: {
                expected: 100,
                actual: 140,
            },
        },
    });
});

test("runRestore stops touching windows once cancelled", async () => {
    const harness = createHarness();
    const window = harness.createWindow({
        rect: { ...MONITORS[0] },
        maximizeHorizontally: true,
        maximizeVertically: true,
        savedRect: { x: 100, y: 100, width: 400, height: 300 },
    });
    let cancelled = false;
    const options = harness.restoreOptions({
        matches: [{
            appClass: "kitty",
            entry: {
                rect: { x: 1000, y: 0, width: 500, height: 400 },
                maximizeHorizontally: false,
                maximizeVertically: false,
                workspace: 0,
                monitor: 1,
            },
            window,
        }],
        isCancelled: () => cancelled,
    });
    const clearMaximize = options.clearMaximize;
    options.clearMaximize = (...args) => {
        clearMaximize(...args);
        cancelled = true;
    };

    const result = await runRestore(options);

    assert.equal(result.cancelled, true);
    assert.deepEqual(harness.operations, ["clearMaximize"]);
    assert.equal(harness.notifications.length, 0);
});

test("runRestore does not report windows closed during the restore", async () => {
    const harness = createHarness();
    const window = harness.createWindow({ rect: { x: 0, y: 0, width: 400, height: 300 } });
    const options = harness.restoreOptions({
        matches: [{
            appClass: "discord",
            entry: {
                rect: { x: 100, y: 100, width: 400, height: 300 },
                maximizeHorizontally: false,
                maximizeVertically: false,
                workspace: 0,
                monitor: 0,
            },
            window,
        }],
    });
    options.applyGeometry = () => {
        window.closed = true;
    };

    const result = await runRestore(options);

    assert.deepEqual(result.mismatches, []);
    assert.equal(harness.notifications.length, 0);
});

test("findRestoreMismatches tolerates small geometry drift but flags monitor and maximize mismatches", () => {
    const target = {
        rect: { x: 100, y: 200, width: 1200, height: 900 },
        maximizeHorizontally: true,
        maximizeVertically: false,
        workspace: 2,
        monitor: 1,
    };

    const withinTolerance = findRestoreMismatches([{
        appClass: "terminal",
        expected: target,
        actual: {
            rect: { x: 104, y: 198, width: 1205, height: 897 },
            maximizeHorizontally: true,
            maximizeVertically: false,
            workspace: 2,
            monitor: 1,
        },
    }], { tolerancePx: 8 });

    assert.deepEqual(withinTolerance, []);

    const mismatched = findRestoreMismatches([{
        appClass: "terminal",
        expected: target,
        actual: {
            rect: { x: 104, y: 198, width: 1205, height: 897 },
            maximizeHorizontally: false,
            maximizeVertically: false,
            workspace: 2,
            monitor: 0,
        },
    }], { tolerancePx: 8 });

    assert.deepEqual(mismatched, [{
        appClass: "terminal",
        differences: {
            maximizeHorizontally: {
                expected: true,
                actual: false,
            },
            monitor: {
                expected: 1,
                actual: 0,
            },
        },
        expected: target,
        actual: {
            rect: { x: 104, y: 198, width: 1205, height: 897 },
            maximizeHorizontally: false,
            maximizeVertically: false,
            workspace: 2,
            monitor: 0,
        },
    }]);
});

test("findRestoreMismatches treats windows on all workspaces as being on any workspace", () => {
    const entry = {
        rect: { x: 0, y: 0, width: 100, height: 100 },
        maximizeHorizontally: false,
        maximizeVertically: false,
        workspace: -1,
        monitor: 0,
    };

    assert.deepEqual(findRestoreMismatches([{
        appClass: "pip",
        expected: entry,
        actual: { ...entry, workspace: 3 },
    }]), []);
    assert.deepEqual(findRestoreMismatches([{
        appClass: "secondary-monitor",
        expected: { ...entry, workspace: 0 },
        actual: entry,
    }]), []);
});

test("runRestore does not wait for a clamped size before maximizing", async () => {
    const harness = createHarness();
    const window = harness.createWindow({ rect: { x: 100, y: 100, width: 400, height: 300 } });
    // Mutter clamps an unmaximized window that is as large as the monitor.
    window.ignoreGeometry = (rect) => ({ ...rect, height: rect.height - 32 });
    const target = {
        rect: { ...MONITORS[1] },
        maximizeHorizontally: true,
        maximizeVertically: true,
        workspace: 0,
        monitor: 1,
    };

    const result = await runRestore(harness.restoreOptions({
        matches: [{ appClass: "obsidian", entry: target, window }],
    }));

    assert.deepEqual(window.state(), target);
    assert.deepEqual(result.mismatches, []);
    assert.ok(harness.now < 500, `took ${harness.now}ms, expected no step timeout`);
});

test("runRestore takes a window out of fullscreen before placing it", async () => {
    const harness = createHarness();
    const window = harness.createWindow({
        rect: { ...MONITORS[0] },
        fullscreen: true,
        savedFullscreenRect: { x: 100, y: 100, width: 400, height: 300 },
    });
    const target = {
        rect: { x: 1100, y: 50, width: 600, height: 500 },
        maximizeHorizontally: false,
        maximizeVertically: false,
        fullscreen: false,
        workspace: 0,
        monitor: 1,
    };

    const result = await runRestore(harness.restoreOptions({
        matches: [{ appClass: "firefox", entry: target, window }],
    }));

    assert.deepEqual(harness.operations, ["clearFullscreen", "applyGeometry", "moveToWorkspace"]);
    assert.equal(window.fullscreen, false);
    assert.deepEqual(window.rect, target.rect);
    assert.deepEqual(result.mismatches, []);
});

test("runRestore leaves a window that is maximized under fullscreen maximized", async () => {
    const harness = createHarness();
    const window = harness.createWindow({
        rect: { ...MONITORS[0] },
        maximizeHorizontally: true,
        maximizeVertically: true,
        fullscreen: true,
        savedFullscreenRect: { ...MONITORS[0], y: 32, height: 768 },
    });
    const target = {
        rect: { ...MONITORS[1] },
        maximizeHorizontally: true,
        maximizeVertically: true,
        workspace: 0,
        monitor: 1,
    };

    const result = await runRestore(harness.restoreOptions({
        matches: [{ appClass: "firefox", entry: target, window }],
    }));

    // Once out of fullscreen it is a maximized window, which just moves.
    assert.deepEqual(harness.operations, ["clearFullscreen", "moveToMonitor", "moveToWorkspace"]);
    assert.deepEqual(window.state(), target);
    assert.deepEqual(result.mismatches, []);
});

test("runRestore moves a window to its saved monitor before making it fullscreen", async () => {
    const harness = createHarness();
    const window = harness.createWindow({ rect: { x: 100, y: 100, width: 400, height: 300 } });
    const target = {
        rect: { ...MONITORS[1] },
        maximizeHorizontally: false,
        maximizeVertically: false,
        fullscreen: true,
        workspace: 0,
        monitor: 1,
    };

    const result = await runRestore(harness.restoreOptions({
        matches: [{ appClass: "mpv", entry: target, window }],
        debug: true,
    }));

    assert.deepEqual(harness.operations, ["moveToMonitor", "applyFullscreen", "moveToWorkspace"]);
    assert.deepEqual(
        harness.logs.filter((event) => event.phase === "step").map((event) => `${event.step}:${event.settled}`),
        ["move-to-monitor:true", "fullscreen:true"],
    );
    assert.deepEqual(window.state(), target);
    assert.deepEqual(result.mismatches, []);
});

test("runRestore moves a fullscreen window between monitors without leaving fullscreen", async () => {
    const harness = createHarness();
    const window = harness.createWindow({ rect: { ...MONITORS[0] }, fullscreen: true });
    const target = {
        rect: { ...MONITORS[1] },
        maximizeHorizontally: false,
        maximizeVertically: false,
        fullscreen: true,
        workspace: 0,
        monitor: 1,
    };

    const result = await runRestore(harness.restoreOptions({
        matches: [{ appClass: "mpv", entry: target, window }],
    }));

    assert.deepEqual(harness.operations, ["moveToMonitor", "moveToWorkspace"]);
    assert.deepEqual(window.state(), target);
    assert.deepEqual(result.mismatches, []);
});

test("findRestoreMismatches flags fullscreen but ignores maximize flags under it", () => {
    const entry = {
        rect: { ...MONITORS[0] },
        maximizeHorizontally: false,
        maximizeVertically: false,
        fullscreen: true,
        workspace: 0,
        monitor: 0,
    };

    assert.deepEqual(findRestoreMismatches([{
        appClass: "mpv",
        expected: entry,
        actual: { ...entry, maximizeHorizontally: true, maximizeVertically: true },
    }]), []);

    assert.deepEqual(findRestoreMismatches([{
        appClass: "mpv",
        expected: entry,
        actual: { ...entry, fullscreen: false },
    }])[0].differences, { fullscreen: { expected: true, actual: false } });

    // Entries saved before fullscreen was tracked have no flag.
    const { fullscreen, ...legacy } = entry;
    assert.deepEqual(findRestoreMismatches([{
        appClass: "mpv",
        expected: legacy,
        actual: { ...legacy, fullscreen: false },
    }]), []);
});

test("runRestore waits for a window the app opened maximized or fullscreen to be placed before moving it", async () => {
    for (const state of [{ maximizeHorizontally: true, maximizeVertically: true }, { fullscreen: true }]) {
        const harness = createHarness();
        const window = harness.createWindow({
            rect: { ...MONITORS[0] },
            ...state,
            unplacedRect: { x: 250, y: 216, width: 500, height: 400 },
        });
        const target = {
            rect: { x: 1100, y: 100, width: 500, height: 400 },
            maximizeHorizontally: false,
            maximizeVertically: false,
            workspace: 0,
            monitor: 1,
        };

        const result = await runRestore(harness.restoreOptions({
            matches: [{ appClass: "firefox", entry: target, window }],
        }));

        assert.deepEqual(window.state(), target);
        assert.deepEqual(result.mismatches, []);
    }
});
