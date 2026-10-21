import test from "node:test";
import assert from "node:assert/strict";

import { buildMenuModel, describeLayoutEntry } from "../extension/menu-model.js";

test("buildMenuModel includes a manual refresh action without persistence side effects", () => {
    const model = buildMenuModel({
        environmentLabel: "Monitor 1 + Monitor 2 + Monitor 3",
        layouts: ["default", "work"],
        defaultLayout: "default",
    });

    assert.equal(model[0].type, "label");
    assert.equal(model[0].text, "Environment: Monitor 1 + Monitor 2 + Monitor 3");

    assert.deepEqual(
        model.slice(2, 5).map((item) => item.type === "action" ? item.id : item.type),
        ["launchApps", "refreshState", "separator"],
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
