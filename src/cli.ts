import { homedir } from "node:os";
import { join } from "node:path";

import { AppsLayoutDbusError, captureLayout, restoreLayout } from "./dbus-client.js";

const DEFAULT_LAYOUT_PATH = join(homedir(), ".config", "apps-layout", "layout.json");

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const parsed = parseArgs(argv);

  try {
    if (parsed.command === "capture") {
      await captureLayout(parsed.layoutPath);
      console.log(`Captured the current layout to ${parsed.layoutPath}`);
      return 0;
    }

    if (parsed.command === "restore") {
      await restoreLayout(parsed.layoutPath);
      console.log(`Restored the current layout from ${parsed.layoutPath}`);
      return 0;
    }
  } catch (error) {
    const message = formatError(error, parsed.layoutPath);
    console.error(message);
    return 1;
  }

  console.error(`Unsupported command: ${parsed.command}`);
  return 2;
}

interface ParsedArgs {
  command: "capture" | "restore";
  layoutPath: string;
}

function parseArgs(argv: string[]): ParsedArgs {
  let layoutPath = DEFAULT_LAYOUT_PATH;
  const positionals: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    if (argument === "--layout") {
      const next = argv[index + 1];
      if (!next) {
        throw new Error("--layout requires a path value.");
      }

      layoutPath = next;
      index += 1;
      continue;
    }

    if (argument === "--help" || argument === "-h") {
      printHelp();
      process.exitCode = 0;
      throw new Error("");
    }

    if (typeof argument === "string") {
      positionals.push(argument);
    }
  }

  const command = positionals[0];
  if (command !== "capture" && command !== "restore") {
    printHelp();
    throw new Error("Expected one command: capture or restore.");
  }

  return { command, layoutPath };
}

function printHelp(): void {
  console.log("Usage: apps-layout [--layout PATH] <capture|restore>");
  console.log("");
  console.log("Commands:");
  console.log("  capture   Capture one rectangle per app class from current windows.");
  console.log("  restore   Restore saved rectangles onto current windows.");
}

function formatError(error: unknown, layoutPath: string): string {
  if (error instanceof AppsLayoutDbusError) {
    return error.message;
  }

  if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
    return `Layout file not found: ${layoutPath}`;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

const entryPath = process.argv[1];
const isDirectExecution =
  typeof entryPath === "string" && import.meta.url === new URL(entryPath, "file:").href;

if (isDirectExecution) {
  const exitCode = await main();
  process.exit(exitCode);
}
