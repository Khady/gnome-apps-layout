import GLib from "gi://GLib";

import { readJsonFile, writeJsonFile } from "./json-file.js";

export const STORE_VERSION = 2;
export const DEFAULT_LAYOUT_NAME = "default";
export const DEFAULT_LAYOUT_PATH = GLib.build_filenamev([
    GLib.get_home_dir(),
    ".config",
    "apps-layout",
    "layout.json",
]);

export function saveStore(path, store) {
    writeJsonFile(path, store);
}

export function loadStore(path) {
    const parsed = readJsonFile(path, "Layout file");
    if (parsed === null) {
        return createEmptyStore();
    }

    if (isVersionTwoStore(parsed)) {
        return parsed;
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
