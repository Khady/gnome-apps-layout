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

/** gdbus parses each argument as GVariant text, so pass an explicit string literal. */
export function toGVariantString(value: string): string {
  return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

export function parseBooleanReply(stdout: string): boolean {
  const match = stdout.trim().match(/^\((true|false),?\)$/);
  if (!match) {
    throw new AppsLayoutDbusError(`Unexpected reply from the Apps Layout extension: ${stdout.trim()}`);
  }

  return match[1] === "true";
}

export function describeDbusFailure(stderr: string): string {
  const match = stderr.match(/GDBus\.Error:([\w.]+):\s*([\s\S]*)/);
  if (!match) {
    return stderr.trim();
  }

  const [, errorName, message] = match;
  if (errorName === "org.freedesktop.DBus.Error.ServiceUnknown") {
    return "The Apps Layout GNOME extension is not running. Is it installed and enabled?";
  }

  return (message ?? "").trim();
}

async function callDbusMethod(method: string, path: string): Promise<void> {
  let stdout: string;
  try {
    ({ stdout } = await execFileAsync("gdbus", [
      "call",
      "--session",
      "--dest",
      APPS_LAYOUT_DBUS_NAME,
      "--object-path",
      APPS_LAYOUT_DBUS_PATH,
      "--method",
      `${APPS_LAYOUT_DBUS_INTERFACE}.${method}`,
      toGVariantString(path),
    ]));
  } catch (error) {
    const stderr = (error as { stderr?: unknown }).stderr;
    const message = typeof stderr === "string" && stderr.trim()
      ? describeDbusFailure(stderr)
      : error instanceof Error ? error.message : String(error);
    throw new AppsLayoutDbusError(message, { cause: error });
  }

  if (!parseBooleanReply(stdout)) {
    throw new AppsLayoutDbusError(`${method} failed. Check the GNOME Shell journal for details.`);
  }
}
