import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const extensionDir = path.resolve("extension");
const mainModuleSpecifier = "resource:///org/gnome/shell/ui/main.js";

test("extension modules use namespace imports for GNOME Shell main.js", () => {
    const offendingFiles = fs.readdirSync(extensionDir)
        .filter((name) => name.endsWith(".js"))
        .filter((name) => {
            const source = fs.readFileSync(path.join(extensionDir, name), "utf8");
            return source.includes(`import Main from "${mainModuleSpecifier}"`)
                || source.includes(`import Main from '${mainModuleSpecifier}'`);
        });

    assert.deepEqual(offendingFiles, []);
});
