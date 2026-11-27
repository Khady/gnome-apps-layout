import test from "node:test";
import assert from "node:assert/strict";

import { buildMenuModel, describeLayoutEntry } from "../extension/menu-model.js";

test("buildMenuModel orders the sections restore, capture, launch", () => {
    const model = buildMenuModel({
        environmentLabel: "Monitor 1 + Monitor 2 + Monitor 3",
        layouts: ["default", "work"],
        defaultLayout: "default",
    });

    assert.equal(model[0].type, "label");
    assert.equal(model[0].text, "Environment: Monitor 1 + Monitor 2 + Monitor 3");

    assert.deepEqual(
        model.slice(1).map((item) => item.id ?? item.type),
        [
            "separator",
            "restoreDefault",
            "autoRestore",
            "layouts",
            "alignFocusedApp",
            "separator",
            "captureDefault",
            "captureAs",
            "captureFocusedWindow",
            "separator",
            "launchApps",
            "editConfig",
        ],
    );
});

test("buildMenuModel exposes focused-window capture targets", () => {
    const model = buildMenuModel({
        environmentLabel: "Monitor 1",
        layouts: ["default", "work"],
        defaultLayout: "work",
    });

    const captureFocusedWindow = model.find((item) => item.type === "captureFocusedWindow");
    assert.deepEqual(captureFocusedWindow, {
        type: "captureFocusedWindow",
        layouts: ["default", "work"],
        defaultLayout: "work",
    });
});

test("buildMenuModel lists the apps of each layout", () => {
    const apps = [{ appClass: "kitty", name: "kitty", detail: "Monitor 1 · workspace 1 · maximized", open: true }];
    const model = buildMenuModel({
        environmentLabel: "Monitor 1",
        layouts: ["default", "work"],
        defaultLayout: "work",
        layoutApps: { work: apps },
    });

    const layouts = model.find((item) => item.type === "layouts");
    assert.deepEqual(layouts.layouts, [
        { name: "default", isDefault: false, apps: [] },
        { name: "work", isDefault: true, apps },
    ]);
});

test("buildMenuModel shows a layout file error", () => {
    const model = buildMenuModel({
        environmentLabel: "Monitor 1",
        layouts: [],
        defaultLayout: null,
        error: "Layout file is not valid JSON",
    });

    assert.deepEqual(model[1], { type: "label", text: "⚠ Layout file is not valid JSON" });
});

test("describeLayoutEntry summarizes monitor, workspace and size", () => {
    const entry = {
        rect: { x: 0, y: 0, width: 1200, height: 900 },
        maximizeHorizontally: false,
        maximizeVertically: false,
        workspace: 0,
        monitor: 1,
    };

    assert.equal(describeLayoutEntry(entry), "Monitor 2 · workspace 1 · 1200×900");
    assert.equal(
        describeLayoutEntry({ ...entry, maximizeHorizontally: true, maximizeVertically: true, workspace: -1 }),
        "Monitor 2 · all workspaces · maximized",
    );
    assert.equal(
        describeLayoutEntry({ ...entry, maximizeVertically: true }),
        "Monitor 2 · workspace 1 · maximized vertically",
    );
    assert.equal(
        describeLayoutEntry({ ...entry, maximizeHorizontally: true, maximizeVertically: true, fullscreen: true }),
        "Monitor 2 · workspace 1 · fullscreen",
    );
});

test("buildMenuModel shows the automatic restore switch after Restore Default", () => {
    const model = buildMenuModel({
        environmentLabel: "Monitor 1",
        layouts: ["default"],
        defaultLayout: "default",
        autoRestore: true,
    });

    const index = model.findIndex((item) => item.id === "restoreDefault");
    assert.deepEqual(model[index + 1], {
        type: "toggle",
        id: "autoRestore",
        label: "Restore on Screen Change",
        checked: true,
    });
});

test("buildMenuModel offers to align the focused app's windows after the layouts", () => {
    const model = buildMenuModel({
        environmentLabel: "Monitor 1",
        layouts: [],
        defaultLayout: null,
    });

    const index = model.findIndex((item) => item.type === "layouts");
    assert.deepEqual(model[index + 1], {
        type: "action",
        id: "alignFocusedApp",
        label: "Align Windows of Focused App",
    });
});
