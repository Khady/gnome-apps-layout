import GLib from "gi://GLib";
import Shell from "gi://Shell";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";

import { loadConfig, openConfigInEditor, setConfigValue } from "./config.js";
import { getCurrentEnvironment, getEnvironmentKey } from "./environment.js";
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
import { ScreenChangeWatcher } from "./screen-watcher.js";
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
        // GNOME Shell disables extensions while the session is locked. The
        // watcher outlives that, so that it notices on unlock that the screens
        // changed in the meantime.
        this._screenWatcher ??= new ScreenChangeWatcher({
            getKey: getEnvironmentKey,
            onChanged: () => this._autoRestore(),
            delayMs: AUTO_RESTORE_DELAY_MS,
            setTimer: (callback, delayMs) => GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
                callback();
                return GLib.SOURCE_REMOVE;
            }),
            clearTimer: (sourceId) => GLib.source_remove(sourceId),
        });
        this._monitorsChangedId = Main.layoutManager.connect("monitors-changed", () => {
            // A restore still running was aimed at the previous screens.
            cancelRestore();
            this._screenWatcher.notify();
        });
        // Catch up on a change made while disabled.
        this._screenWatcher.notify();

        this._indicator = new AppsLayoutIndicator({
            getMenuState: () => this.getMenuState(),
            launchApps: () => this.launchConfiguredApps(),
            editConfig: () => openConfigInEditor(global.create_app_launch_context(global.get_current_time(), -1)),
            captureDefault: () => this.captureDefaultLayout(),
            captureNamed: (layoutName) => this.captureNamedLayout(layoutName),
            captureFocusedToNamed: (layoutName) => this.captureFocusedWindowToNamedLayout(layoutName),
            restoreDefault: () => this.restoreDefaultLayout(),
            restoreNamed: (layoutName) => this.restoreNamedLayout(layoutName),
            alignFocusedApp: () => this.alignFocusedAppWindows(),
            setSetting: (key, value) => setConfigValue(key, value),
        });
        Main.panel.addToStatusArea("apps-layout", this._indicator);
    }

    disable() {
        Main.layoutManager.disconnect(this._monitorsChangedId);
        // Kept for the next enable().
        this._screenWatcher.stop();
        cancelRestore();

        if (this._indicator) {
            this._indicator.destroy();
            this._indicator = null;
        }
    }

    _autoRestore() {
        try {
            // Nothing to arrange while no screen is on, e.g. with the lid closed.
            if (!loadConfig().autoRestore || getEnvironmentKey() === null) {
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
            console.log(restoreLayout(apps) > 0
                ? `Apps Layout auto-restore: restoring ${layoutName} for ${environment.label}`
                : `Apps Layout auto-restore: none of the apps in ${layoutName} are open`);
        } catch (error) {
            logError(error, "Apps Layout auto-restore failed");
            Main.notify("Apps Layout", `Automatic restore failed: ${error.message}`);
        }
    }

    getMenuState() {
        const environment = getCurrentEnvironment();

        const state = { environmentLabel: environment.label, layouts: [], defaultLayout: null, error: null };
        try {
            state.autoRestore = loadConfig().autoRestore;
        } catch (error) {
            logError(error, "Apps Layout failed to load the config file");
            state.error = error.message;
        }

        let store;
        try {
            store = loadStore(DEFAULT_LAYOUT_PATH);
        } catch (error) {
            logError(error, "Apps Layout failed to load the layout file");
            return { ...state, error: error.message };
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
            ...state,
            layouts,
            defaultLayout: getDefaultLayoutName(store, environment.key),
            layoutApps,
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
        restoreOpenWindows(layout.apps);
    }

    restoreNamedLayout(layoutName) {
        const environment = getCurrentEnvironment();
        const store = loadStore(DEFAULT_LAYOUT_PATH);
        const layout = getNamedLayout(store, environment.key, layoutName);
        restoreOpenWindows(layout.apps);
    }

    // Gives every window of the focused app the focused window's state,
    // without saving anything to the layout file.
    alignFocusedAppWindows() {
        const { appClass, entry } = captureFocusedWindow();
        restoreLayout({ [appClass]: entry });
    }
}

function restoreOpenWindows(apps) {
    if (restoreLayout(apps) === 0) {
        throw new Error("None of the apps in this layout have an open window.");
    }
}

function getAppDisplayName(appClass) {
    const appSystem = Shell.AppSystem.get_default();
    const app = appSystem.lookup_startup_wmclass(appClass) ?? appSystem.lookup_desktop_wmclass(appClass);
    return app?.get_name() ?? appClass;
}
