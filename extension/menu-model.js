export function buildMenuModel({ environmentLabel, layouts, defaultLayout }) {
    return [
        {
            type: "label",
            text: `Environment: ${environmentLabel}`,
        },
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
            id: "refreshState",
            label: "Refresh",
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
            type: "layouts",
            layouts,
            defaultLayout,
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
    ];
}
