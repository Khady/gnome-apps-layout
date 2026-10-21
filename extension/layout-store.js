import GLib from "gi://GLib";

export const STORE_VERSION = 2;
export const DEFAULT_LAYOUT_NAME = "default";
export const DEFAULT_LAYOUT_PATH = GLib.build_filenamev([
    GLib.get_home_dir(),
    ".config",
    "apps-layout",
    "layout.json",
]);

export function saveStore(path, store) {
    const directory = GLib.path_get_dirname(path);
    GLib.mkdir_with_parents(directory, 0o755);

    GLib.file_set_contents(path, `${JSON.stringify(sortStore(store), null, 2)}\n`);
}

export function loadStore(path, currentEnvironment = null) {
    let contents;
    try {
        [, contents] = GLib.file_get_contents(path);
    } catch (error) {
        // GJS throws instead of returning ok=false.
        if (error instanceof GLib.Error && error.matches(GLib.file_error_quark(), GLib.FileError.NOENT)) {
            return createEmptyStore();
        }
        throw error;
    }

    const text = new TextDecoder().decode(contents);
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch (error) {
        throw new Error(`Layout file ${path} is not valid JSON: ${error.message}`);
    }

    if (isVersionTwoStore(parsed)) {
        return parsed;
    }

    if (currentEnvironment && isLegacyLayout(parsed)) {
        return migrateLegacyLayout(parsed, currentEnvironment);
    }

    throw new Error(`Layout file ${path} does not contain a valid Apps Layout store.`);
}

export function createEmptyStore() {
    return {
        version: STORE_VERSION,
        environments: {},
    };
}

export function ensureEnvironment(store, environment) {
    if (!Object.hasOwn(store.environments, environment.key)) {
        store.environments[environment.key] = {
            label: environment.label,
            defaultLayout: null,
            layouts: {},
        };
    }

    const entry = store.environments[environment.key];
    entry.label = environment.label;
    return entry;
}

export function validateLayoutName(layoutName) {
    if (layoutName in Object.prototype) {
        throw new Error(`"${layoutName}" cannot be used as a layout name.`);
    }
}

export function saveNamedLayout(store, environment, layoutName, apps, setAsDefault = false) {
    validateLayoutName(layoutName);
    const environmentEntry = ensureEnvironment(store, environment);
    environmentEntry.layouts[layoutName] = {
        updatedAt: new Date().toISOString(),
        apps,
    };

    if (setAsDefault || !environmentEntry.defaultLayout) {
        environmentEntry.defaultLayout = layoutName;
    }
}

export function updateNamedLayoutApp(store, environmentKey, layoutName, appClass, entry) {
    const layout = getNamedLayout(store, environmentKey, layoutName);
    layout.apps[appClass] = entry;
    layout.updatedAt = new Date().toISOString();
}

export function getLayoutNames(store, environmentKey) {
    const environmentEntry = store.environments[environmentKey];
    if (!environmentEntry) {
        return [];
    }

    return Object.keys(environmentEntry.layouts).sort((left, right) => left.localeCompare(right));
}

export function getDefaultLayoutName(store, environmentKey) {
    return store.environments[environmentKey]?.defaultLayout ?? null;
}

export function getNamedLayout(store, environmentKey, layoutName) {
    const environmentEntry = Object.hasOwn(store.environments, environmentKey)
        ? store.environments[environmentKey]
        : null;
    if (!environmentEntry) {
        throw new Error("No layouts are saved for the current environment.");
    }

    const layout = Object.hasOwn(environmentEntry.layouts, layoutName)
        ? environmentEntry.layouts[layoutName]
        : null;
    if (!layout) {
        throw new Error(`Layout ${layoutName} does not exist for the current environment.`);
    }

    return layout;
}

export function getDefaultLayout(store, environmentKey) {
    const layoutName = getDefaultLayoutName(store, environmentKey);
    if (!layoutName) {
        throw new Error("No default layout is saved for the current environment.");
    }

    return {
        layoutName,
        layout: getNamedLayout(store, environmentKey, layoutName),
    };
}

function isVersionTwoStore(value) {
    return (
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value) &&
        value.version === STORE_VERSION &&
        typeof value.environments === "object" &&
        value.environments !== null &&
        !Array.isArray(value.environments)
    );
}

function isLegacyLayout(value) {
    return (
        typeof value === "object" &&
        value !== null &&
        !Array.isArray(value) &&
        !("version" in value) &&
        Object.values(value).every((entry) => typeof entry === "object" && entry !== null)
    );
}

function migrateLegacyLayout(layout, environment) {
    const store = createEmptyStore();
    saveNamedLayout(store, environment, DEFAULT_LAYOUT_NAME, layout, true);
    return store;
}

function sortStore(store) {
    const sortedEnvironments = {};
    for (const environmentKey of Object.keys(store.environments).sort((left, right) => left.localeCompare(right))) {
        const environment = store.environments[environmentKey];
        const sortedLayouts = {};
        for (const layoutName of Object.keys(environment.layouts).sort((left, right) => left.localeCompare(right))) {
            sortedLayouts[layoutName] = {
                updatedAt: environment.layouts[layoutName].updatedAt,
                apps: sortApps(environment.layouts[layoutName].apps),
            };
        }

        sortedEnvironments[environmentKey] = {
            label: environment.label,
            defaultLayout: environment.defaultLayout,
            layouts: sortedLayouts,
        };
    }

    return {
        version: STORE_VERSION,
        environments: sortedEnvironments,
    };
}

function sortApps(apps) {
    const sortedApps = {};
    for (const appClass of Object.keys(apps).sort((left, right) => left.localeCompare(right))) {
        sortedApps[appClass] = apps[appClass];
    }
    return sortedApps;
}
