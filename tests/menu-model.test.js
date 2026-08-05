import test from "node:test";
import assert from "node:assert/strict";

import { buildMenuModel } from "../extension/menu-model.js";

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
