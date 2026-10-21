import * as Main from "resource:///org/gnome/shell/ui/main.js";

export function getCurrentEnvironment() {
    const { monitors, primaryIndex } = Main.layoutManager;
    const entries = monitors
        .map((monitor) => ({
            index: monitor.index,
            name: `Monitor ${monitor.index + 1} (${monitor.width}x${monitor.height})`,
            x: monitor.x,
            y: monitor.y,
            width: monitor.width,
            height: monitor.height,
            scale: monitor.geometry_scale,
            primary: monitor.index === primaryIndex,
        }))
        .sort((left, right) =>
            left.x - right.x ||
            left.y - right.y ||
            left.index - right.index,
        );

    if (entries.length === 0) {
        throw new Error("No active monitors were detected.");
    }

    // Saved layouts are keyed by this string, so its format must not change.
    // getEnvironmentKey relies on it being built from the monitors alone.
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
    };
}

/** The current environment's key, or null when no monitor is active. */
export function getEnvironmentKey() {
    return Main.layoutManager.monitors.length === 0 ? null : getCurrentEnvironment().key;
}
