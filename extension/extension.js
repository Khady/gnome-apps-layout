import GLib from "gi://GLib";
import Shell from "gi://Shell";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";

import { loadConfig, openConfigInEditor, setConfigValue } from "./config.js";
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
import { AppsLayoutIndicator } from "./panel-menu.js";
import {
    cancelRestore,
    captureCurrentLayout,
    captureFocusedWindow,
    getOpenAppClasses,
    restoreLayout,
} from "./window-state.js";

// Docks often connect their screens one after the other, and Mutter moves
// windows off removed screens itself, so wait for things to settle.
const AUTO_RESTORE_DELAY_MS = 2000;

export default class AppsLayoutExtension extends Extension {
    enable() {
        this._environmentKey = getEnvironmentKey();
        this._environmentChanged = false;
        this._autoRestoreSourceId = 0;
        this._monitorsChangedId = Main.layoutManager.connect("monitors-changed", () => this._onMonitorsChanged());

        this._indicator = new AppsLayoutIndicator({
            getMenuState: () => this.getMenuState(),
            launchApps: () => this.launchConfiguredApps(),
            editConfig: () => openConfigInEditor(global.create_app_launch_context(global.get_current_time(), -1)),
            captureDefault: () => this.captureDefaultLayout(),
            captureNamed: (layoutName) => this.captureNamedLayout(layoutName),
            captureFocusedToNamed: (layoutName) => this.captureFocusedWindowToNamedLayout(layoutName),
            restoreDefault: () => this.restoreDefaultLayout(),
            restoreNamed: (layoutName) => this.restoreNamedLayout(layoutName),
            setAutoRestore: (enabled) => setConfigValue("autoRestore", enabled),
        });
        Main.panel.addToStatusArea("apps-layout", this._indicator);
    }

    disable() {
        Main.layoutManager.disconnect(this._monitorsChangedId);
        if (this._autoRestoreSourceId) {
            GLib.source_remove(this._autoRestoreSourceId);
            this._autoRestoreSourceId = 0;
        }
        cancelRestore();

        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }

    _onMonitorsChanged() {
        // A restore still running was aimed at the previous screens.
        cancelRestore();

        // Unplugging and replugging within the delay still counts as a change.
        if (getEnvironmentKey() !== this._environmentKey) {
            this._environmentChanged = true;
        }

        if (this._autoRestoreSourceId) {
            GLib.source_remove(this._autoRestoreSourceId);
        }
        this._autoRestoreSourceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, AUTO_RESTORE_DELAY_MS, () => {
            this._autoRestoreSourceId = 0;
            const changed = this._environmentChanged;
            this._environmentKey = getEnvironmentKey();
            this._environmentChanged = false;
            // Resuming from suspend also reports a monitor change. Only a
            // different set of screens should undo the current arrangement.
            if (changed) {
                this._autoRestore();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _autoRestore() {
        try {
            if (!loadConfig().autoRestore) {
                return;
            }

            const environment = getCurrentEnvironment();
            const store = loadStore(DEFAULT_LAYOUT_PATH);
            const layoutName = getDefaultLayoutName(store, environment.key);
            if (!layoutName) {
                console.log(`Apps Layout auto-restore: no layout saved for ${environment.label}`);
                return;
            }

            const { apps } = getNamedLayout(store, environment.key, layoutName);
            const openAppClasses = getOpenAppClasses();
            if (!Object.keys(apps).some((appClass) => openAppClasses.has(appClass))) {
                console.log(`Apps Layout auto-restore: none of the apps in ${layoutName} are open`);
                return;
            }

            console.log(`Apps Layout auto-restore: restoring ${layoutName} for ${environment.label}`);
            restoreLayout(apps);
        } catch (error) {
            logError(error, "Apps Layout auto-restore failed");
            Main.notify("Apps Layout", `Automatic restore failed: ${error.message}`);
        }
    }

    getMenuState() {
        const environment = getCurrentEnvironment();

        let autoRestore = false;
        let configError = null;
        try {
            ({ autoRestore } = loadConfig());
        } catch (error) {
            logError(error, "Apps Layout failed to load the config file");
            configError = error.message;
        }

        let store;
        try {
            store = loadStore(DEFAULT_LAYOUT_PATH);
        } catch (error) {
            logError(error, "Apps Layout failed to load the layout file");
            return {
                environmentLabel: environment.label,
                layouts: [],
                defaultLayout: null,
                layoutApps: {},
                autoRestore,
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
            autoRestore,
            error: configError,
        };
    }

    launchConfiguredApps() {
        const { launchApps } = loadConfig();
        const appSystem = Shell.AppSystem.get_default();
        const launchContext = global.create_app_launch_context(global.get_current_time(), -1);
        const failures = [];

        for (const appId of launchApps) {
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

    captureDefaultLayout() {
        this.captureNamedLayout(DEFAULT_LAYOUT_NAME, true);
    }

    captureNamedLayout(layoutName, setAsDefault = false) {
        const environment = getCurrentEnvironment();
        const store = loadStore(DEFAULT_LAYOUT_PATH);
        const layout = captureCurrentLayout();
        saveNamedLayout(store, environment, layoutName, layout, setAsDefault);
        saveStore(DEFAULT_LAYOUT_PATH, store);
    }

    captureFocusedWindowToNamedLayout(layoutName) {
        const environment = getCurrentEnvironment();
        const store = loadStore(DEFAULT_LAYOUT_PATH);
        const { appClass, entry } = captureFocusedWindow();
        updateNamedLayoutApp(store, environment.key, layoutName, appClass, entry);
        saveStore(DEFAULT_LAYOUT_PATH, store);
    }

    restoreDefaultLayout() {
        const environment = getCurrentEnvironment();
        const store = loadStore(DEFAULT_LAYOUT_PATH);
        const { layout } = getDefaultLayout(store, environment.key);
        restoreLayout(layout.apps);
    }

    restoreNamedLayout(layoutName) {
        const environment = getCurrentEnvironment();
        const store = loadStore(DEFAULT_LAYOUT_PATH);
        const layout = getNamedLayout(store, environment.key, layoutName);
        restoreLayout(layout.apps);
    }
}

function getEnvironmentKey() {
    try {
        return getCurrentEnvironment().key;
    } catch {
        // No active monitors, e.g. while the lid is closed.
        return null;
    }
}

function getAppDisplayName(appClass) {
    const appSystem = Shell.AppSystem.get_default();
    const app = appSystem.lookup_startup_wmclass(appClass) ?? appSystem.lookup_desktop_wmclass(appClass);
    return app?.get_name() ?? appClass;
}
