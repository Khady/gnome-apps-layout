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

function logPhase(logEvent, restoreId, phase, snapshots) {
    logEvent({
        restoreId,
        phase,
        windows: snapshots,
    });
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
    for (const key of ["x", "y", "width", "height"]) {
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
            compareField(differences, "maximizeHorizontally", expected.maximizeHorizontally, actual.maximizeHorizontally);
            compareField(differences, "maximizeVertically", expected.maximizeVertically, actual.maximizeVertically);
            compareField(differences, "workspace", expected.workspace, actual.workspace);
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

export function runPhasedRestore({
    matches,
    captureState,
    clearMaximize,
    moveToTarget,
    applyGeometry,
    applyMaximize,
    schedule,
    logEvent,
    notifyMismatch,
    createRestoreId = () => `${Date.now()}`,
    debug = false,
    settleDelayMs = 0,
    verifyDelayMs = 0,
    tolerancePx = 0,
}) {
    if (!matches || matches.length === 0) {
        return null;
    }

    const restoreId = createRestoreId();

    logPhase(logEvent, restoreId, "before", captureSnapshots(matches, captureState));

    for (const match of matches) {
        clearMaximize(match.window, match.entry);
    }
    if (debug) {
        logPhase(logEvent, restoreId, "after-clear-maximize", captureSnapshots(matches, captureState));
    }

    for (const match of matches) {
        moveToTarget(match.window, match.entry);
    }
    if (debug) {
        logPhase(logEvent, restoreId, "after-relocation", captureSnapshots(matches, captureState));
    }

    schedule(settleDelayMs, () => {
        for (const match of matches) {
            applyGeometry(match.window, match.entry);
        }
        if (debug) {
            logPhase(logEvent, restoreId, "after-geometry", captureSnapshots(matches, captureState));
        }

        for (const match of matches) {
            applyMaximize(match.window, match.entry);
        }
        if (debug) {
            logPhase(logEvent, restoreId, "after-maximize", captureSnapshots(matches, captureState));
        }

        schedule(verifyDelayMs, () => {
            const verifiedSnapshots = captureSnapshots(matches, captureState);
            const mismatches = findRestoreMismatches(verifiedSnapshots, { tolerancePx });

            logEvent({
                restoreId,
                phase: "verified",
                mismatches,
                windows: verifiedSnapshots,
            });

            if (mismatches.length > 0) {
                notifyMismatch({ restoreId, mismatches });
            }
        });
    });

    return restoreId;
}
