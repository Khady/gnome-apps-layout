export function describeLayoutEntry(entry) {
    const parts = [`Monitor ${entry.monitor + 1}`];

    if (entry.workspace >= 0) {
        parts.push(`workspace ${entry.workspace + 1}`);
    } else {
        parts.push("all workspaces");
    }

    if (entry.fullscreen) {
        parts.push("fullscreen");
    } else if (entry.maximizeHorizontally && entry.maximizeVertically) {
        parts.push("maximized");
    } else if (entry.maximizeHorizontally) {
        parts.push("maximized horizontally");
    } else if (entry.maximizeVertically) {
        parts.push("maximized vertically");
    } else {
        parts.push(`${entry.rect.width}×${entry.rect.height}`);
    }

    return parts.join(" · ");
}

export function buildMenuModel({
    environmentLabel,
    layouts,
    defaultLayout,
    layoutApps = {},
    autoRestore = false,
    error = null,
}) {
    const model = [
        {
            type: "label",
            text: `Environment: ${environmentLabel}`,
        },
    ];

    if (error) {
        model.push({
            type: "label",
            text: `⚠ ${error}`,
        });
    }

    model.push(
        {
            type: "separator",
        },
        {
            type: "action",
            id: "launchApps",
            label: "Launch Apps",
        },
        {
            type: "action",
            id: "editConfig",
            label: "Edit Apps to Launch…",
        },
        {
            type: "separator",
        },
        {
            type: "action",
            id: "restoreDefault",
            label: "Restore Default",
            sensitive: Boolean(defaultLayout),
        },
        {
            type: "toggle",
            id: "autoRestore",
            label: "Restore on Screen Change",
            checked: autoRestore,
        },
        {
            type: "layouts",
            layouts: layouts.map((name) => ({
                name,
                isDefault: name === defaultLayout,
                apps: layoutApps[name] ?? [],
            })),
        },
        {
            type: "action",
            id: "alignFocusedApp",
            label: "Align Windows of Focused App",
        },
        {
            type: "separator",
        },
        {
            type: "action",
            id: "captureDefault",
            label: "Capture as Default",
        },
        {
            type: "captureAs",
        },
        {
            type: "captureFocusedWindow",
            layouts,
            defaultLayout,
        },
    );

    return model;
}
