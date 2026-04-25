import * as Main from "resource:///org/gnome/shell/ui/main.js";

export function getCurrentEnvironment() {
    const entries = Main.layoutManager.monitors
        .map((monitor, index) => normalizeMonitor(monitor, index))
        .sort((left, right) =>
            left.x - right.x ||
            left.y - right.y ||
            left.index - right.index,
        );

    if (entries.length === 0) {
        throw new Error("No active monitors were detected.");
    }

    const key = entries
        .map((entry) =>
            [
                `index=${entry.index}`,
                `${entry.width}x${entry.height}`,
                `scale=${entry.scale}`,
                `x=${entry.x}`,
                `y=${entry.y}`,
            ].join("|"),
        )
        .join("||");

    const label = entries
        .map((entry) => (entry.primary ? `${entry.name} (primary)` : entry.name))
        .join(" + ");

    return {
        key,
        label,
        monitors: entries,
    };
}

function normalizeMonitor(monitor, index) {
    const geometry = getMonitorGeometry(index, monitor);
    const scale = getMonitorScale(index, monitor);
    const primaryMonitorIndex = Main.layoutManager.primaryIndex;

    return {
        index,
        name: index === primaryMonitorIndex ? `Monitor ${index + 1}` : `Monitor ${index + 1}`,
        x: geometry.x,
        y: geometry.y,
        width: geometry.width,
        height: geometry.height,
        scale,
        primary: index === primaryMonitorIndex,
    };
}

function getMonitorGeometry(index, fallbackMonitor) {
    if (global.display && typeof global.display.get_monitor_geometry === "function") {
        try {
            const geometry = global.display.get_monitor_geometry(index);
            if (geometry) {
                return {
                    x: geometry.x,
                    y: geometry.y,
                    width: geometry.width,
                    height: geometry.height,
                };
            }
        } catch (error) {
            logError(error, `Apps Layout failed to read geometry for monitor ${index}`);
        }
    }

    return {
        x: fallbackMonitor.x,
        y: fallbackMonitor.y,
        width: fallbackMonitor.width,
        height: fallbackMonitor.height,
    };
}

function getMonitorScale(index, monitor) {
    if (global.display && typeof global.display.get_monitor_scale === "function") {
        try {
            return global.display.get_monitor_scale(index);
        } catch (error) {
            logError(error, `Apps Layout failed to read scale for monitor ${index}`);
        }
    }

    if (typeof monitor.scale === "number") {
        return monitor.scale;
    }

    return 1;
}
