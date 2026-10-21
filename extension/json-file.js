import GLib from "gi://GLib";

/** Returns the parsed contents of a JSON file, or null if it does not exist. */
export function readJsonFile(path, description) {
    let contents;
    try {
        [, contents] = GLib.file_get_contents(path);
    } catch (error) {
        // GJS throws instead of returning ok=false.
        if (error instanceof GLib.Error && error.matches(GLib.file_error_quark(), GLib.FileError.NOENT)) {
            return null;
        }
        throw error;
    }

    try {
        return JSON.parse(new TextDecoder().decode(contents));
    } catch (error) {
        throw new Error(`${description} ${path} is not valid JSON: ${error.message}`);
    }
}

export function writeJsonFile(path, value) {
    GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
    GLib.file_set_contents(path, `${JSON.stringify(value, null, 2)}\n`);
}
