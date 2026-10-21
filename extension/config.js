import Gio from "gi://Gio";
import GLib from "gi://GLib";

export const CONFIG_PATH = GLib.build_filenamev([
    GLib.get_home_dir(),
    ".config",
    "apps-layout",
    "config.json",
]);

const DEFAULT_CONFIG = {
    // Restore the default layout of the new set of screens when screens are
    // plugged in or unplugged.
    autoRestore: true,
    // Desktop file IDs, as listed in /usr/share/applications or
    // ~/.local/share/applications.
    launchApps: [
        "cursor.desktop",
        "org.gnome.Terminal.desktop",
        "org.mozilla.firefox.desktop",
        "com.slack.Slack.desktop",
        "md.obsidian.Obsidian.desktop",
    ],
};

function readConfigFile() {
    let contents;
    try {
        [, contents] = GLib.file_get_contents(CONFIG_PATH);
    } catch (error) {
        if (error instanceof GLib.Error && error.matches(GLib.file_error_quark(), GLib.FileError.NOENT)) {
            return null;
        }
        throw error;
    }

    try {
        return JSON.parse(new TextDecoder().decode(contents));
    } catch (error) {
        throw new Error(`Config file ${CONFIG_PATH} is not valid JSON: ${error.message}`);
    }
}

function writeConfigFile(config) {
    GLib.mkdir_with_parents(GLib.path_get_dirname(CONFIG_PATH), 0o755);
    GLib.file_set_contents(CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`);
}

export function loadConfig() {
    const config = { ...DEFAULT_CONFIG, ...readConfigFile() };

    const { launchApps, autoRestore } = config;
    if (!Array.isArray(launchApps) || !launchApps.every((appId) => typeof appId === "string")) {
        throw new Error(`Config file ${CONFIG_PATH} needs "launchApps" to be a list of desktop file IDs.`);
    }
    if (typeof autoRestore !== "boolean") {
        throw new Error(`Config file ${CONFIG_PATH} needs "autoRestore" to be true or false.`);
    }

    return { launchApps, autoRestore };
}

/** Changes one setting, keeping everything else in the file as it is. */
export function setConfigValue(key, value) {
    writeConfigFile({ ...(readConfigFile() ?? DEFAULT_CONFIG), [key]: value });
}

/** Opens the config file in the default text editor, creating it first if needed. */
export function openConfigInEditor(launchContext) {
    if (!GLib.file_test(CONFIG_PATH, GLib.FileTest.EXISTS)) {
        writeConfigFile(DEFAULT_CONFIG);
    }

    const file = Gio.File.new_for_path(CONFIG_PATH);
    // JSON files often open in a browser, so ask for a text editor explicitly.
    const editor = Gio.AppInfo.get_default_for_type("text/plain", false);
    if (editor) {
        editor.launch([file], launchContext);
    } else {
        Gio.AppInfo.launch_default_for_uri(file.get_uri(), launchContext);
    }
}
