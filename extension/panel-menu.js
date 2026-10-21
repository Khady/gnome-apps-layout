import Clutter from "gi://Clutter";
import GLib from "gi://GLib";
import GObject from "gi://GObject";
import St from "gi://St";

import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";

import { buildMenuModel } from "./menu-model.js";

export class AppsLayoutIndicator extends PanelMenu.Button {
    static {
        GObject.registerClass(this);
    }

    constructor(callbacks) {
        super(0.5, "Apps Layout");

        this._callbacks = callbacks;
        this._state = {
            environmentLabel: "",
            layouts: [],
            defaultLayout: null,
            layoutApps: {},
            error: null,
        };
        this._refreshSourceId = 0;

        const icon = new St.Icon({
            icon_name: "view-grid-symbolic",
            style_class: "system-status-icon",
        });
        this.add_child(icon);

        this.menu.connect("open-state-changed", (_menu, open) => {
            if (open) {
                this._refreshState();
            }
        });
    }

    setState(state) {
        this._state = state;
        this._rebuildMenu();
    }

    _rebuildMenu() {
        this.menu.removeAll();

        const model = buildMenuModel(this._state);

        for (const item of model) {
            switch (item.type) {
                case "label":
                    this._addLabelItem(item.text);
                    break;
                case "separator":
                    this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
                    break;
                case "action":
                    this._addActionItem(item);
                    break;
                case "layouts":
                    this._addLayoutsMenu(item.layouts);
                    break;
                case "captureAs":
                    this._addCaptureAsMenu();
                    break;
                case "captureFocusedWindow":
                    this._addCaptureFocusedWindowMenu(item.layouts, item.defaultLayout);
                    break;
            }
        }
    }

    _addLabelItem(text) {
        const item = new PopupMenu.PopupMenuItem(text);
        item.setSensitive(false);
        this.menu.addMenuItem(item);
    }

    _addActionItem(item) {
        const action = this.menu.addAction(item.label, () => {
            switch (item.id) {
                case "launchApps":
                    this._invoke(() => this._callbacks.launchApps());
                    break;
                case "refreshState":
                    this._queueRefresh();
                    break;
                case "restoreDefault":
                    this._invoke(() => this._callbacks.restoreDefault());
                    break;
                case "captureDefault":
                    this._invoke(() => this._callbacks.captureDefault());
                    this._queueRefresh();
                    break;
            }
        });

        if (typeof item.sensitive === "boolean") {
            action.setSensitive(item.sensitive);
        }
    }

    _addLayoutsMenu(layouts) {
        const layoutsSubMenu = new PopupMenu.PopupSubMenuMenuItem("Layouts");
        if (layouts.length === 0) {
            const emptyItem = new PopupMenu.PopupMenuItem("No layouts saved");
            emptyItem.setSensitive(false);
            layoutsSubMenu.menu.addMenuItem(emptyItem);
        }

        layouts.forEach((layout, index) => {
            if (index > 0) {
                layoutsSubMenu.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            }

            const label = layout.isDefault ? `Restore ${layout.name} (default)` : `Restore ${layout.name}`;
            layoutsSubMenu.menu.addAction(label, () => {
                this._invoke(() => this._callbacks.restoreNamed(layout.name));
            });

            for (const app of layout.apps) {
                const text = app.open ? `${app.name} — ${app.detail}` : `${app.name} — ${app.detail} (not open)`;
                const appItem = new PopupMenu.PopupMenuItem(text, {
                    reactive: false,
                    can_focus: false,
                    style_class: "apps-layout-app-row",
                });
                // A dot marks the apps a restore would move right now.
                appItem.setOrnament(app.open ? PopupMenu.Ornament.DOT : PopupMenu.Ornament.NO_DOT);
                layoutsSubMenu.menu.addMenuItem(appItem);
            }
        });

        this.menu.addMenuItem(layoutsSubMenu);
    }

    _addCaptureAsMenu() {
        const captureAs = new PopupMenu.PopupSubMenuMenuItem("Capture As...");
        const entryItem = new PopupMenu.PopupBaseMenuItem({ reactive: false, can_focus: false });
        const row = new St.BoxLayout({
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
            style_class: "apps-layout-capture-row",
        });
        const entry = new St.Entry({
            hint_text: "Layout name",
            text: "",
            style_class: "apps-layout-entry",
            x_expand: true,
            can_focus: true,
        });
        row.add_child(entry);

        const saveButton = new St.Button({
            label: "Save",
            style_class: "button",
            can_focus: true,
        });
        row.add_child(saveButton);

        entryItem.add_child(row);
        captureAs.menu.addMenuItem(entryItem);

        const submit = () => {
            const layoutName = entry.get_text().trim();
            if (!layoutName) {
                return;
            }

            this._invoke(() => this._callbacks.captureNamed(layoutName));
            entry.set_text("");
            captureAs.menu.close();
            this._queueRefresh();
        };

        saveButton.connect("clicked", submit);
        entry.clutter_text.connect("activate", submit);

        this.menu.addMenuItem(captureAs);
    }

    _addCaptureFocusedWindowMenu(layouts, defaultLayout) {
        const captureWindow = new PopupMenu.PopupSubMenuMenuItem("Add Focused Window To...");

        if (layouts.length === 0) {
            const emptyItem = new PopupMenu.PopupMenuItem("No layouts saved");
            emptyItem.setSensitive(false);
            captureWindow.menu.addMenuItem(emptyItem);
            this.menu.addMenuItem(captureWindow);
            return;
        }

        if (defaultLayout) {
            captureWindow.menu.addAction(`Default (${defaultLayout})`, () => {
                this._captureFocusedWindowTo(defaultLayout);
            });

            if (layouts.some((layoutName) => layoutName !== defaultLayout)) {
                captureWindow.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            }
        }

        for (const layoutName of layouts) {
            if (layoutName === defaultLayout) {
                continue;
            }

            captureWindow.menu.addAction(layoutName, () => {
                this._captureFocusedWindowTo(layoutName);
            });
        }

        this.menu.addMenuItem(captureWindow);
    }

    _captureFocusedWindowTo(layoutName) {
        this._invoke(() => this._callbacks.captureFocusedToNamed(layoutName));
        this._queueRefresh();
    }

    refresh() {
        this._refreshState();
    }

    _refreshState() {
        try {
            this.setState(this._callbacks.getMenuState());
        } catch (error) {
            logError(error, "Apps Layout failed to read the menu state");
            this.setState({
                environmentLabel: "unknown",
                layouts: [],
                defaultLayout: null,
                layoutApps: {},
                error: error.message ?? String(error),
            });
        }
    }

    // Rebuilding the menu destroys its items, so never do it from inside an
    // item's own activate handler.
    _queueRefresh() {
        if (this._refreshSourceId) {
            return;
        }

        this._refreshSourceId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._refreshSourceId = 0;
            this._refreshState();
            return GLib.SOURCE_REMOVE;
        });
    }

    _invoke(callback) {
        try {
            callback();
        } catch (error) {
            logError(error, "Apps Layout panel action failed");
            Main.notify("Apps Layout", error.message ?? "The panel action failed.");
        }
    }

    destroy() {
        if (this._refreshSourceId) {
            GLib.source_remove(this._refreshSourceId);
            this._refreshSourceId = 0;
        }

        super.destroy();
    }
}

export function addIndicator(indicator) {
    Main.panel.addToStatusArea("apps-layout", indicator);
}
