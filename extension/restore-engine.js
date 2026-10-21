const RECT_KEYS = ["x", "y", "width", "height"];

function cloneValue(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function captureSnapshots(matches, captureState) {
    return matches.map((match) => ({
        appClass: match.appClass,
        expected: cloneValue(match.entry),
        actual: cloneValue(captureState(match.window)),
    }));
}

function compareField(differences, field, expected, actual) {
    if (expected !== actual) {
        differences[field] = { expected, actual };
    }
}

function compareRect(differences, expectedRect, actualRect, tolerancePx) {
    if (!expectedRect || !actualRect) {
        if (expectedRect !== actualRect) {
            differences.rect = {
                expected: expectedRect,
                actual: actualRect,
            };
        }
        return;
    }

    const rectDifferences = {};
    for (const key of RECT_KEYS) {
        if (Math.abs(expectedRect[key] - actualRect[key]) > tolerancePx) {
            rectDifferences[key] = {
                expected: expectedRect[key],
                actual: actualRect[key],
            };
        }
    }

    if (Object.keys(rectDifferences).length > 0) {
        differences.rect = rectDifferences;
    }
}

function rectsClose(left, right, tolerancePx) {
    return RECT_KEYS.every((key) => Math.abs(left[key] - right[key]) <= tolerancePx);
}

/**
 * Whether the window is on the target monitor with the geometry that matters
 * before maximizing: along a maximized axis Mutter replaces the position and
 * size anyway, and may clamp them before that.
 */
function isPlacedForMaximize(state, entry, tolerancePx) {
    const keys = [
        ...(entry.maximizeHorizontally ? [] : ["x", "width"]),
        ...(entry.maximizeVertically ? [] : ["y", "height"]),
    ];

    return state.monitor === entry.monitor &&
        keys.every((key) => Math.abs(state.rect[key] - entry.rect[key]) <= tolerancePx);
}

function isFullyMaximized(state) {
    return Boolean(state.maximizeHorizontally && state.maximizeVertically);
}

function isAnyMaximized(state) {
    return Boolean(state.maximizeHorizontally || state.maximizeVertically);
}

function isFullscreen(state) {
    return Boolean(state.fullscreen);
}

export function findRestoreMismatches(snapshots, { tolerancePx = 0 } = {}) {
    const mismatches = [];

    for (const snapshot of snapshots) {
        const differences = {};
        const expected = snapshot.expected ?? snapshot.entry;
        const actual = snapshot.actual;

        if (!actual) {
            differences.actual = {
                expected: "window state",
                actual: actual ?? null,
            };
        } else {
            compareRect(differences, expected.rect, actual.rect, tolerancePx);
            // Layouts saved before fullscreen was tracked have no flag.
            compareField(differences, "fullscreen", isFullscreen(expected), isFullscreen(actual));
            // A fullscreen window keeps its maximize flags underneath, and a
            // restore leaves them alone.
            if (!isFullscreen(expected)) {
                compareField(differences, "maximizeHorizontally", expected.maximizeHorizontally, actual.maximizeHorizontally);
                compareField(differences, "maximizeVertically", expected.maximizeVertically, actual.maximizeVertically);
            }
            // -1 means "on all workspaces", which includes every specific one.
            // Windows on secondary monitors are on all workspaces by default.
            if (expected.workspace >= 0 && actual.workspace >= 0) {
                compareField(differences, "workspace", expected.workspace, actual.workspace);
            }
            compareField(differences, "monitor", expected.monitor, actual.monitor);
        }

        if (Object.keys(differences).length > 0) {
            mismatches.push({
                appClass: snapshot.appClass,
                expected,
                actual,
                differences,
            });
        }
    }

    return mismatches;
}

/**
 * Polls `predicate` until it returns true, the timeout elapses, or the restore
 * is cancelled. Window changes on Wayland only land once the client has acked
 * the configure, so every step has to wait for the compositor to report it.
 */
export async function waitUntil(predicate, { sleep, timeoutMs, intervalMs, isCancelled = () => false }) {
    let waitedMs = 0;

    while (!isCancelled()) {
        if (predicate()) {
            return { settled: true, waitedMs };
        }

        if (waitedMs >= timeoutMs) {
            break;
        }

        await sleep(intervalMs);
        waitedMs += intervalMs;
    }

    return { settled: false, waitedMs };
}

async function restoreWindow(match, context) {
    const { window, entry } = match;
    const { captureState, moveToWorkspace, isCancelled } = context;
    const read = () => captureState(window);

    await restoreWindowPlacement(match, context, read);

    // Whether a window has workspaces depends on its monitor, so this goes last.
    if (read() && !isCancelled()) {
        moveToWorkspace(window, entry);
    }
}

async function restoreWindowPlacement(match, context, read) {
    const { window, entry, appClass } = match;
    const {
        clearMaximize,
        clearFullscreen,
        applyFullscreen,
        moveToMonitor,
        applyGeometry,
        applyMaximize,
        isCancelled,
        tolerancePx,
    } = context;

    const runStep = async (step, operation, predicate, timeoutMs = context.stepTimeoutMs) => {
        if (isCancelled()) {
            return false;
        }

        operation();
        const result = await waitUntil(() => {
            const state = read();
            return !state || predicate(state);
        }, {
            sleep: context.sleep,
            timeoutMs,
            intervalMs: context.pollIntervalMs,
            isCancelled,
        });

        if (context.debug || !result.settled) {
            context.logEvent({
                restoreId: context.restoreId,
                phase: "step",
                step,
                appClass,
                settled: result.settled,
                waitedMs: result.waitedMs,
                expected: cloneValue(entry),
                actual: cloneValue(read()),
            });
        }

        return Boolean(read()) && !isCancelled();
    };

    let initial = read();
    if (!initial || isCancelled()) {
        return;
    }

    if (isFullscreen(entry)) {
        // Fullscreen covers the monitor the window is on, so move it there
        // first. Mutter keeps a fullscreen window fullscreen when it moves.
        if (initial.monitor !== entry.monitor) {
            const moved = await runStep(
                "move-to-monitor",
                () => moveToMonitor(window, entry),
                (state) =>
                    state.monitor === entry.monitor &&
                    (!isFullscreen(state) || rectsClose(state.rect, entry.rect, tolerancePx)),
            );
            if (!moved) {
                return;
            }
        }

        if (!isFullscreen(read())) {
            await runStep(
                "fullscreen",
                () => applyFullscreen(window, entry),
                (state) =>
                    isFullscreen(state) &&
                    state.monitor === entry.monitor &&
                    rectsClose(state.rect, entry.rect, tolerancePx),
            );
        }
        return;
    }

    if (isFullscreen(initial)) {
        const left = await runStep(
            "clear-fullscreen",
            () => clearFullscreen(window, entry),
            // As with maximize, the flag flips immediately but the rect only
            // changes once the client has resized.
            (state) => !isFullscreen(state) && !rectsClose(state.rect, initial.rect, 0),
            context.unmaximizeTimeoutMs,
        );
        if (!left) {
            return;
        }
        // The window may still be maximized underneath.
        initial = read();
    }

    // A maximized window can be moved between monitors as is: Mutter keeps it
    // maximized and resizes it to the new work area. Unmaximizing it first
    // would make it jump to its pre-maximize rect, which may be elsewhere.
    if (isFullyMaximized(entry) && isFullyMaximized(initial)) {
        if (initial.monitor !== entry.monitor) {
            await runStep(
                "move-to-monitor",
                () => moveToMonitor(window, entry),
                (state) => state.monitor === entry.monitor && isFullyMaximized(state),
            );
        }
        return;
    }

    if (isAnyMaximized(initial)) {
        const unmaximized = await runStep(
            "clear-maximize",
            () => clearMaximize(window, entry),
            // The flags flip immediately but the rect only changes once the
            // client has resized. If the saved rect equals the maximized rect,
            // nothing changes and the shorter timeout lets us carry on.
            (state) => !isAnyMaximized(state) && !rectsClose(state.rect, initial.rect, 0),
            context.unmaximizeTimeoutMs,
        );
        if (!unmaximized) {
            return;
        }
    }

    const continued = await runStep(
        "geometry",
        () => applyGeometry(window, entry),
        (state) => isPlacedForMaximize(state, entry, tolerancePx),
    );
    if (!continued || !isAnyMaximized(entry)) {
        return;
    }

    // Maximizing uses the monitor the window is currently on, so this must only
    // happen once the new geometry has landed on the target monitor.
    await runStep(
        "maximize",
        () => applyMaximize(window, entry),
        (state) =>
            state.maximizeHorizontally === entry.maximizeHorizontally &&
            state.maximizeVertically === entry.maximizeVertically &&
            state.monitor === entry.monitor &&
            rectsClose(state.rect, entry.rect, tolerancePx),
    );
}

export async function runRestore({
    matches,
    captureState,
    clearMaximize,
    clearFullscreen,
    applyFullscreen,
    moveToWorkspace,
    moveToMonitor,
    applyGeometry,
    applyMaximize,
    sleep,
    logEvent,
    notifyMismatch,
    createRestoreId = () => `${Date.now()}`,
    isCancelled = () => false,
    debug = false,
    tolerancePx = 0,
    pollIntervalMs = 20,
    stepTimeoutMs = 1500,
    unmaximizeTimeoutMs = 500,
    verifyDelayMs = 100,
}) {
    if (!matches || matches.length === 0) {
        return null;
    }

    const restoreId = createRestoreId();
    const context = {
        restoreId,
        captureState,
        clearMaximize,
        clearFullscreen,
        applyFullscreen,
        moveToWorkspace,
        moveToMonitor,
        applyGeometry,
        applyMaximize,
        sleep,
        logEvent,
        isCancelled,
        debug,
        tolerancePx,
        pollIntervalMs,
        stepTimeoutMs,
        unmaximizeTimeoutMs,
    };

    logEvent({
        restoreId,
        phase: "before",
        windows: captureSnapshots(matches, captureState),
    });

    await Promise.all(matches.map((match) => restoreWindow(match, context)));

    if (!isCancelled()) {
        // Give clients a moment to settle anything still in flight.
        await sleep(verifyDelayMs);
    }

    if (isCancelled()) {
        logEvent({ restoreId, phase: "cancelled" });
        return { restoreId, cancelled: true, mismatches: [] };
    }

    const snapshots = captureSnapshots(matches, captureState);
    // Windows closed while the restore was running are not mismatches.
    const openSnapshots = snapshots.filter((snapshot) => snapshot.actual);
    const mismatches = findRestoreMismatches(openSnapshots, { tolerancePx });

    logEvent({
        restoreId,
        phase: "verified",
        mismatches,
        windows: snapshots,
    });

    if (mismatches.length > 0) {
        notifyMismatch({ restoreId, mismatches });
    }

    return { restoreId, cancelled: false, mismatches };
}
