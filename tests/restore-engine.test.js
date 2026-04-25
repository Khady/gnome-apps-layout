import test from "node:test";
import assert from "node:assert/strict";

import { findRestoreMismatches, runPhasedRestore } from "../extension/restore-engine.js";

function createFakeWindow(overrides = {}) {
    return {
        state: {
            rect: {
                x: 10,
                y: 20,
                width: 800,
                height: 600,
            },
            maximizeHorizontally: false,
            maximizeVertically: false,
            workspace: 0,
            monitor: 0,
            ...overrides,
        },
    };
}

function cloneState(window) {
    return structuredClone(window.state);
}

function flushNext(queue) {
    const next = queue.shift();
    assert.ok(next, "expected a scheduled callback");
    next.callback();
    return next;
}

test("runPhasedRestore performs relocation before geometry and records every phase in debug mode", () => {
    const queue = [];
    const operations = [];
    const logs = [];
    const notifications = [];
    const target = {
        rect: { x: 100, y: 200, width: 1200, height: 900 },
        maximizeHorizontally: true,
        maximizeVertically: false,
        workspace: 2,
        monitor: 1,
    };
    const window = createFakeWindow({
        maximizeHorizontally: true,
        workspace: 0,
        monitor: 0,
    });

    runPhasedRestore({
        matches: [{
            appClass: "firefox",
            entry: target,
            window,
        }],
        captureState: cloneState,
        clearMaximize(currentWindow) {
            operations.push("clearMaximize");
            currentWindow.state.maximizeHorizontally = false;
            currentWindow.state.maximizeVertically = false;
        },
        moveToTarget(currentWindow, entry) {
            operations.push("moveToTarget");
            currentWindow.state.monitor = entry.monitor;
            currentWindow.state.workspace = entry.workspace;
        },
        applyGeometry(currentWindow, entry) {
            operations.push("applyGeometry");
            currentWindow.state.rect = structuredClone(entry.rect);
        },
        applyMaximize(currentWindow, entry) {
            operations.push("applyMaximize");
            currentWindow.state.maximizeHorizontally = entry.maximizeHorizontally;
            currentWindow.state.maximizeVertically = entry.maximizeVertically;
        },
        schedule(delayMs, callback) {
            queue.push({ delayMs, callback });
        },
        logEvent(event) {
            logs.push(event);
        },
        notifyMismatch(payload) {
            notifications.push(payload);
        },
        createRestoreId: () => "restore-test-1",
        debug: true,
        settleDelayMs: 25,
        verifyDelayMs: 50,
        tolerancePx: 0,
    });

    assert.deepEqual(operations, ["clearMaximize", "moveToTarget"]);
    assert.deepEqual(logs.map((event) => event.phase), [
        "before",
        "after-clear-maximize",
        "after-relocation",
    ]);
    assert.equal(queue.length, 1);
    assert.equal(queue[0].delayMs, 25);

    flushNext(queue);

    assert.deepEqual(operations, [
        "clearMaximize",
        "moveToTarget",
        "applyGeometry",
        "applyMaximize",
    ]);
    assert.deepEqual(logs.map((event) => event.phase), [
        "before",
        "after-clear-maximize",
        "after-relocation",
        "after-geometry",
        "after-maximize",
    ]);
    assert.equal(queue.length, 1);
    assert.equal(queue[0].delayMs, 50);

    flushNext(queue);

    assert.deepEqual(logs.map((event) => event.phase), [
        "before",
        "after-clear-maximize",
        "after-relocation",
        "after-geometry",
        "after-maximize",
        "verified",
    ]);
    assert.equal(notifications.length, 0);
    assert.deepEqual(window.state, target);
});

test("runPhasedRestore notifies when the verified state still differs from the target", () => {
    const queue = [];
    const notifications = [];
    const target = {
        rect: { x: 100, y: 200, width: 1200, height: 900 },
        maximizeHorizontally: false,
        maximizeVertically: false,
        workspace: 1,
        monitor: 1,
    };
    const window = createFakeWindow();

    runPhasedRestore({
        matches: [{
            appClass: "slack",
            entry: target,
            window,
        }],
        captureState: cloneState,
        clearMaximize() {},
        moveToTarget(currentWindow, entry) {
            currentWindow.state.monitor = entry.monitor;
            currentWindow.state.workspace = entry.workspace;
        },
        applyGeometry(currentWindow, entry) {
            currentWindow.state.rect = {
                ...entry.rect,
                x: entry.rect.x + 40,
            };
        },
        applyMaximize() {},
        schedule(delayMs, callback) {
            queue.push({ delayMs, callback });
        },
        logEvent() {},
        notifyMismatch(payload) {
            notifications.push(payload);
        },
        createRestoreId: () => "restore-test-2",
        debug: false,
        settleDelayMs: 5,
        verifyDelayMs: 5,
        tolerancePx: 8,
    });

    flushNext(queue);
    flushNext(queue);

    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].restoreId, "restore-test-2");
    assert.equal(notifications[0].mismatches.length, 1);
    assert.equal(notifications[0].mismatches[0].appClass, "slack");
    assert.deepEqual(notifications[0].mismatches[0].differences, {
        rect: {
            x: {
                expected: 100,
                actual: 140,
            },
        },
    });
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
        entry: target,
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
        entry: target,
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
