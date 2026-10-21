import test from "node:test";
import assert from "node:assert/strict";

import { ScreenChangeWatcher } from "../extension/screen-watcher.js";

function createWatcher(initialKey) {
    let now = 0;
    let nextId = 1;
    const timers = new Map();
    const harness = {
        key: initialKey,
        changes: 0,
        advance(ms) {
            now += ms;
            for (const [id, timer] of [...timers].sort((left, right) => left[1].at - right[1].at)) {
                if (timer.at <= now && timers.has(id)) {
                    timers.delete(id);
                    timer.callback();
                }
            }
        },
        get pendingTimers() {
            return timers.size;
        },
    };

    harness.watcher = new ScreenChangeWatcher({
        getKey: () => harness.key,
        onChanged: () => {
            harness.changes += 1;
        },
        delayMs: 2000,
        setTimer: (callback, delayMs) => {
            const id = nextId++;
            timers.set(id, { at: now + delayMs, callback });
            return id;
        },
        clearTimer: (id) => timers.delete(id),
    });
    return harness;
}

test("ScreenChangeWatcher reports a new set of screens once they have settled", () => {
    const harness = createWatcher("laptop");

    harness.key = "docked";
    harness.watcher.notify();
    harness.advance(1000);
    // A dock connecting its second screen restarts the wait.
    harness.watcher.notify();
    harness.advance(1500);
    assert.equal(harness.changes, 0);

    harness.advance(500);
    assert.equal(harness.changes, 1);
});

test("ScreenChangeWatcher ignores monitor changes that keep the same screens", () => {
    const harness = createWatcher("docked");

    harness.watcher.notify();
    harness.advance(2000);

    assert.equal(harness.changes, 0);
});

test("ScreenChangeWatcher reports unplugging and replugging within the delay", () => {
    const harness = createWatcher("docked");

    harness.key = "laptop";
    harness.watcher.notify();
    harness.advance(500);
    harness.key = "docked";
    harness.watcher.notify();
    harness.advance(2000);

    assert.equal(harness.changes, 1);

    // The new set of screens is now the settled one.
    harness.watcher.notify();
    harness.advance(2000);
    assert.equal(harness.changes, 1);
});

test("ScreenChangeWatcher stops waiting once destroyed", () => {
    const harness = createWatcher("laptop");

    harness.key = "docked";
    harness.watcher.notify();
    harness.watcher.destroy();
    harness.advance(2000);

    assert.equal(harness.changes, 0);
    assert.equal(harness.pendingTimers, 0);
});
