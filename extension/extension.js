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
import { describeLayoutEntry } from "./menu-model.js";
import { AppsLayoutIndicator, addIndicator } from "./panel-menu.js";
import {
    cancelRestore,
    captureCurrentLayout,
    captureFocusedWindow,
    getOpenAppClasses,
    restoreLayout,
} from "./window-state.js";

const LAUNCHER_APP_IDS = [
    "cursor.desktop",
    "org.gnome.Terminal.desktop",
    "org.mozilla.firefox.desktop",
    "com.slack.Slack.desktop",
    "md.obsidian.Obsidian.desktop",
];

// Errors thrown from these methods are returned to the caller as D-Bus errors,
// so the CLI can show what went wrong.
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
            throw error;
        }
    }

    Restore(path) {
        try {
            this._extension.restoreDefaultLayout(path);
            return true;
        } catch (error) {
            logError(error, `Apps Layout D-Bus Restore failed for ${path}`);
            throw error;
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
            launchApps: () => this.launchConfiguredApps(),
            captureDefault: () => this.captureDefaultLayout(),
            captureNamed: (layoutName) => this.captureNamedLayout(layoutName),
            captureFocusedToNamed: (layoutName) => this.captureFocusedWindowToNamedLayout(layoutName),
            restoreDefault: () => this.restoreDefaultLayout(),
            restoreNamed: (layoutName) => this.restoreNamedLayout(layoutName),
        });
        addIndicator(this._indicator);
        this._indicator.refresh();
    }

    disable() {
        cancelRestore();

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

        let store;
        try {
            store = loadStore(path, environment);
        } catch (error) {
            logError(error, "Apps Layout failed to load the layout file");
            return {
                environmentLabel: environment.label,
                layouts: [],
                defaultLayout: null,
                layoutApps: {},
                error: error.message,
            };
        }

        const layouts = getLayoutNames(store, environment.key);
        const openAppClasses = getOpenAppClasses();
        const layoutApps = {};
        for (const layoutName of layouts) {
            const { apps } = getNamedLayout(store, environment.key, layoutName);
            layoutApps[layoutName] = Object.keys(apps)
                .map((appClass) => ({
                    appClass,
                    name: getAppDisplayName(appClass),
                    detail: describeLayoutEntry(apps[appClass]),
                    open: openAppClasses.has(appClass),
                }))
                .sort((left, right) => left.name.localeCompare(right.name));
        }

        return {
            environmentLabel: environment.label,
            layouts,
            defaultLayout: getDefaultLayoutName(store, environment.key),
            layoutApps,
            error: null,
        };
    }

    launchConfiguredApps() {
        const appSystem = Shell.AppSystem.get_default();
        const launchContext = global.create_app_launch_context(global.get_current_time(), -1);
        const failures = [];

        for (const appId of LAUNCHER_APP_IDS) {
            const app = appSystem.lookup_app(appId);
            if (!app) {
                logError(new Error(`Unknown app ID: ${appId}`), "Apps Layout failed to launch configured app");
                failures.push(appId);
                continue;
            }

            try {
                app.appInfo.launch([], launchContext);
            } catch (error) {
                logError(error, `Apps Layout failed to launch ${appId}`);
                failures.push(appId);
            }
        }

        if (failures.length > 0) {
            throw new Error(`Failed to launch: ${failures.join(", ")}`);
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
    }

    captureFocusedWindowToNamedLayout(layoutName, path = DEFAULT_LAYOUT_PATH) {
        const environment = getCurrentEnvironment();
        const store = loadStore(path, environment);
        const { appClass, entry } = captureFocusedWindow();
        updateNamedLayoutApp(store, environment.key, layoutName, appClass, entry);
        saveStore(path, store);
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
}

function getAppDisplayName(appClass) {
    const appSystem = Shell.AppSystem.get_default();
    const app = appSystem.lookup_startup_wmclass(appClass) ?? appSystem.lookup_desktop_wmclass(appClass);
    return app?.get_name() ?? appClass;
}
