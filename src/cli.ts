#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { captureLayout, restoreLayout } from "./dbus-client.js";

const DEFAULT_LAYOUT_PATH = join(homedir(), ".config", "apps-layout", "layout.json");
const USAGE = `Usage: apps-layout [--layout PATH] <capture|restore>

Commands:
  capture   Capture one rectangle per app class from current windows.
  restore   Restore saved rectangles onto current windows.`;

type Command = "capture" | "restore";

export type ParsedArgs =
  | { kind: "help" }
  | { kind: "run"; command: Command; layoutPath: string };

export class UsageError extends Error {}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  let parsed: ParsedArgs;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message);
      console.error("");
      console.error(USAGE);
      return 2;
    }
    throw error;
  }

  if (parsed.kind === "help") {
    console.log(USAGE);
    return 0;
  }

  try {
    if (parsed.command === "capture") {
      await captureLayout(parsed.layoutPath);
      console.log(`Captured the current layout to ${parsed.layoutPath}`);
    } else {
      await restoreLayout(parsed.layoutPath);
      console.log(`Restored the current layout from ${parsed.layoutPath}`);
    }
    return 0;
  } catch (error) {
    console.error(formatError(error));
    return 1;
  }
}

export function parseArgs(argv: string[], cwd = process.cwd()): ParsedArgs {
  let layoutPath = DEFAULT_LAYOUT_PATH;
  const positionals: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index] as string;

    if (argument === "--help" || argument === "-h") {
      return { kind: "help" };
    }

    if (argument === "--layout" || argument.startsWith("--layout=")) {
      const value = argument === "--layout" ? argv[index + 1] : argument.slice("--layout=".length);
      if (!value) {
        throw new UsageError("--layout requires a path value.");
      }

      // The path is resolved by GNOME Shell, whose working directory is not ours.
      layoutPath = resolve(cwd, value);
      if (argument === "--layout") {
        index += 1;
      }
      continue;
    }

    if (argument.startsWith("-")) {
      throw new UsageError(`Unknown option: ${argument}`);
    }

    positionals.push(argument);
  }

  const [command, ...extra] = positionals;
  if (command !== "capture" && command !== "restore") {
    throw new UsageError(command ? `Unknown command: ${command}` : "Expected one command: capture or restore.");
  }

  if (extra.length > 0) {
    throw new UsageError(`Unexpected arguments: ${extra.join(" ")}`);
  }

  return { kind: "run", command, layoutPath };
}

function formatError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isDirectExecution(): boolean {
  const entryPath = process.argv[1];
  if (!entryPath) {
    return false;
  }

  // argv[1] may be a symlink (node_modules/.bin, pnpm link) while
  // import.meta.url is always the real path.
  try {
    return realpathSync(entryPath) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  process.exitCode = await main();
}
