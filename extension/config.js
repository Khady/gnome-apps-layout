import Gio from "gi://Gio";
import GLib from "gi://GLib";

import { readJsonFile, writeJsonFile } from "./json-file.js";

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
    return readJsonFile(CONFIG_PATH, "Config file");
}

export function loadConfig() {
    const { launchApps, autoRestore } = { ...DEFAULT_CONFIG, ...readConfigFile() };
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
    writeJsonFile(CONFIG_PATH, { ...(readConfigFile() ?? DEFAULT_CONFIG), [key]: value });
}

/** Opens the config file in the default text editor, creating it first if needed. */
export function openConfigInEditor(launchContext) {
    if (!GLib.file_test(CONFIG_PATH, GLib.FileTest.EXISTS)) {
        writeJsonFile(CONFIG_PATH, DEFAULT_CONFIG);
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
