import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const APPS_LAYOUT_DBUS_NAME = "com.louisroche.AppsLayout";
export const APPS_LAYOUT_DBUS_PATH = "/com/louisroche/AppsLayout";
export const APPS_LAYOUT_DBUS_INTERFACE = "com.louisroche.AppsLayout";

export class AppsLayoutDbusError extends Error {}

export async function captureLayout(path: string): Promise<void> {
  await callDbusMethod("Capture", path);
}

export async function restoreLayout(path: string): Promise<void> {
  await callDbusMethod("Restore", path);
}

async function callDbusMethod(method: string, path: string): Promise<void> {
  try {
    await execFileAsync("gdbus", [
      "call",
      "--session",
      "--dest",
      APPS_LAYOUT_DBUS_NAME,
      "--object-path",
      APPS_LAYOUT_DBUS_PATH,
      "--method",
      `${APPS_LAYOUT_DBUS_INTERFACE}.${method}`,
      path,
    ]);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new AppsLayoutDbusError(
      `Failed to call the Apps Layout GNOME extension over D-Bus: ${message}`,
      { cause: error },
    );
  }
}
