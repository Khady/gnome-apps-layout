import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";

import { parseArgs, UsageError } from "../src/cli.ts";
import { describeDbusFailure, parseBooleanReply, toGVariantString } from "../src/dbus-client.ts";

const defaultLayoutPath = path.join(os.homedir(), ".config", "apps-layout", "layout.json");

test("parseArgs handles help and commands", () => {
    assert.deepEqual(parseArgs(["--help"]), { kind: "help" });
    assert.deepEqual(parseArgs(["restore", "-h"]), { kind: "help" });
    assert.deepEqual(parseArgs(["capture"]), { kind: "run", command: "capture", layoutPath: defaultLayoutPath });
});

test("parseArgs resolves relative layout paths against the caller's directory", () => {
    assert.deepEqual(parseArgs(["--layout", "work.json", "restore"], "/home/me/layouts"), {
        kind: "run",
        command: "restore",
        layoutPath: "/home/me/layouts/work.json",
    });
    assert.equal(parseArgs(["--layout=../x.json", "capture"], "/home/me/layouts").layoutPath, "/home/me/x.json");
});

test("parseArgs rejects invalid usage with a UsageError", () => {
    for (const argv of [[], ["bogus"], ["--layout"], ["--verbose", "capture"], ["capture", "restore"]]) {
        assert.throws(() => parseArgs(argv), UsageError, `expected a UsageError for ${JSON.stringify(argv)}`);
    }
});

test("parseBooleanReply reads gdbus output", () => {
    assert.equal(parseBooleanReply("(true,)\n"), true);
    assert.equal(parseBooleanReply("(false,)\n"), false);
    assert.throws(() => parseBooleanReply("()\n"));
});

test("describeDbusFailure extracts the extension's error message", () => {
    assert.equal(
        describeDbusFailure("Erreur : GDBus.Error:org.gnome.gjs.JSError.Error: No default layout is saved for the current environment.\n"),
        "No default layout is saved for the current environment.",
    );
    assert.match(
        describeDbusFailure("Error: GDBus.Error:org.freedesktop.DBus.Error.ServiceUnknown: The name is not activatable\n"),
        /not running/,
    );
});

test("toGVariantString escapes quotes and backslashes", () => {
    assert.equal(toGVariantString("/tmp/it's a \\path.json"), "'/tmp/it\\'s a \\\\path.json'");
});
