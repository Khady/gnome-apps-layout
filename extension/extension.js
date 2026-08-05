import Gio from "gi://Gio";
import Shell from "gi://Shell";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";

import {
    APPS_LAYOUT_DBUS_INTERFACE,
    APPS_LAYOUT_DBUS_NAME,
    APPS_LAYOUT_DBUS_PATH,
} from "./dbus-interface.js";
import { getCurrentEnvironment } from "./environment.js";
import {
    DEFAULT_LAYOUT_NAME,
    DEFAULT_LAYOUT_PATH,
    getDefaultLayout,
    getDefaultLayoutName,
    getLayoutNames,
    getNamedLayout,
    loadStore,
    saveNamedLayout,
    saveStore,
    updateNamedLayoutApp,
} from "./layout-store.js";
import { AppsLayoutIndicator, addIndicator } from "./panel-menu.js";
import { captureCurrentLayout, captureFocusedWindow, restoreLayout } from "./window-state.js";

const LAUNCHER_APP_IDS = [
    "cursor.desktop",
    "org.gnome.Terminal.desktop",
    "org.mozilla.firefox.desktop",
    "com.slack.Slack.desktop",
    "md.obsidian.Obsidian.desktop",
];

class AppsLayoutService {
    constructor(extension) {
        this._extension = extension;
    }

    Capture(path) {
        try {
            this._extension.captureDefaultLayout(path);
            return true;
        } catch (error) {
            logError(error, `Apps Layout D-Bus Capture failed for ${path}`);
            return false;
        }
    }

    Restore(path) {
        try {
            this._extension.restoreDefaultLayout(path);
            return true;
        } catch (error) {
            logError(error, `Apps Layout D-Bus Restore failed for ${path}`);
            return false;
        }
    }
}

export default class AppsLayoutExtension extends Extension {
    enable() {
        this._service = new AppsLayoutService(this);
        this._dbusObject = Gio.DBusExportedObject.wrapJSObject(
            APPS_LAYOUT_DBUS_INTERFACE,
            this._service,
        );
        this._dbusObject.export(Gio.DBus.session, APPS_LAYOUT_DBUS_PATH);
        this._nameId = Gio.DBus.session.own_name(
            APPS_LAYOUT_DBUS_NAME,
            Gio.BusNameOwnerFlags.NONE,
            null,
            null,
        );

        this._indicator = new AppsLayoutIndicator({
            getMenuState: () => this.getMenuState(),
            refreshState: () => this.refreshState(),
            launchApps: () => this.launchConfiguredApps(),
            captureDefault: () => this.captureDefaultLayout(),
            captureNamed: (layoutName) => this.captureNamedLayout(layoutName),
            captureFocusedToNamed: (layoutName) => this.captureFocusedWindowToNamedLayout(layoutName),
            restoreDefault: () => this.restoreDefaultLayout(),
            restoreNamed: (layoutName) => this.restoreNamedLayout(layoutName),
        });
        addIndicator(this._indicator);
        this._refreshIndicator();
    }

    disable() {
        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }

        if (this._nameId) {
            Gio.DBus.session.unown_name(this._nameId);
            this._nameId = null;
        }

        if (this._dbusObject) {
            this._dbusObject.flush();
            this._dbusObject.unexport();
            this._dbusObject = null;
        }

        this._service = null;
    }

    getMenuState(path = DEFAULT_LAYOUT_PATH) {
        const environment = getCurrentEnvironment();
        const store = loadStore(path, environment);

        return {
            environmentLabel: environment.label,
            layouts: getLayoutNames(store, environment.key),
            defaultLayout: getDefaultLayoutName(store, environment.key),
        };
    }

    refreshState(path = DEFAULT_LAYOUT_PATH) {
        this._refreshIndicator(path);
    }

    launchConfiguredApps() {
        const appSystem = Shell.AppSystem.get_default();
        const launchContext = global.create_app_launch_context(global.get_current_time(), -1);

        for (const appId of LAUNCHER_APP_IDS) {
            const app = appSystem.lookup_app(appId);
            if (!app) {
                logError(new Error(`Unknown app ID: ${appId}`), "Apps Layout failed to launch configured app");
                continue;
            }

            app.appInfo.launch([], launchContext);
        }
    }

    captureDefaultLayout(path = DEFAULT_LAYOUT_PATH) {
        this.captureNamedLayout(DEFAULT_LAYOUT_NAME, path, true);
    }

    captureNamedLayout(layoutName, path = DEFAULT_LAYOUT_PATH, setAsDefault = false) {
        const environment = getCurrentEnvironment();
        const store = loadStore(path, environment);
        const layout = captureCurrentLayout();
        saveNamedLayout(store, environment, layoutName, layout, setAsDefault);
        saveStore(path, store);
        this._refreshIndicator(path);
    }

    captureFocusedWindowToNamedLayout(layoutName, path = DEFAULT_LAYOUT_PATH) {
        const environment = getCurrentEnvironment();
        const store = loadStore(path, environment);
        const { appClass, entry } = captureFocusedWindow();
        updateNamedLayoutApp(store, environment.key, layoutName, appClass, entry);
        saveStore(path, store);
        this._refreshIndicator(path);
    }

    restoreDefaultLayout(path = DEFAULT_LAYOUT_PATH) {
        const environment = getCurrentEnvironment();
        const store = loadStore(path, environment);
        const { layout } = getDefaultLayout(store, environment.key);
        restoreLayout(layout.apps);
    }

    restoreNamedLayout(layoutName, path = DEFAULT_LAYOUT_PATH) {
        const environment = getCurrentEnvironment();
        const store = loadStore(path, environment);
        const layout = getNamedLayout(store, environment.key, layoutName);
        restoreLayout(layout.apps);
    }

    _refreshIndicator(path = DEFAULT_LAYOUT_PATH) {
        if (!this._indicator) {
            return;
        }

        this._indicator.setState(this.getMenuState(path));
    }
}
