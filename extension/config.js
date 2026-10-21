import Gio from "gi://Gio";
import GLib from "gi://GLib";

export const CONFIG_PATH = GLib.build_filenamev([
    GLib.get_home_dir(),
    ".config",
    "apps-layout",
    "config.json",
]);

// Desktop file IDs, as listed in /usr/share/applications or
// ~/.local/share/applications.
const DEFAULT_CONFIG = {
    launchApps: [
        "cursor.desktop",
        "org.gnome.Terminal.desktop",
        "org.mozilla.firefox.desktop",
        "com.slack.Slack.desktop",
        "md.obsidian.Obsidian.desktop",
    ],
};

export function loadConfig() {
    let contents;
    try {
        [, contents] = GLib.file_get_contents(CONFIG_PATH);
    } catch (error) {
        if (error instanceof GLib.Error && error.matches(GLib.file_error_quark(), GLib.FileError.NOENT)) {
            return DEFAULT_CONFIG;
        }
        throw error;
    }

    let config;
    try {
        config = JSON.parse(new TextDecoder().decode(contents));
    } catch (error) {
        throw new Error(`Config file ${CONFIG_PATH} is not valid JSON: ${error.message}`);
    }

    const { launchApps } = config ?? {};
    if (!Array.isArray(launchApps) || !launchApps.every((appId) => typeof appId === "string")) {
        throw new Error(`Config file ${CONFIG_PATH} needs "launchApps" to be a list of desktop file IDs.`);
    }

    return { launchApps };
}

/** Opens the config file in the default text editor, creating it first if needed. */
export function openConfigInEditor(launchContext) {
    if (!GLib.file_test(CONFIG_PATH, GLib.FileTest.EXISTS)) {
        GLib.mkdir_with_parents(GLib.path_get_dirname(CONFIG_PATH), 0o755);
        GLib.file_set_contents(CONFIG_PATH, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`);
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
