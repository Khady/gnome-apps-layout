# Apps Layout

`apps-layout` is a local GNOME Shell extension plus a thin TypeScript CLI for Fedora GNOME on Wayland. The extension captures and restores app-based layout state directly from GNOME Shell so it can preserve Tactile-managed layouts more faithfully than a geometry-only CLI.

## Constraints

- It only acts on windows that already exist.
- It matches by app class, not window title.
- If several windows belong to the same app, they are all restored to the same saved state and overlap exactly.
- Only top-level application windows are captured and restored. Dialogs and other windows with a parent are left alone.
- Windows on all workspaces, including windows on secondary monitors when workspaces only exist on the primary monitor, are saved with workspace `-1` and keep that state on restore.
- A fullscreen window is saved as fullscreen on its monitor. GNOME Shell does not expose the size it had before going fullscreen, so restoring a fullscreen entry only makes the window fullscreen on that monitor and leaves its maximize state as it is.
- Layouts saved before fullscreen was tracked restore those windows as normal windows the size of the monitor. Capture them again to save them as fullscreen.
- With dynamic workspaces, restoring to a workspace that does not exist yet creates it. GNOME Shell still removes workspaces that end up empty, so a window can land on a lower workspace than the saved one.
- The CLI depends on the local GNOME Shell extension from this repository being installed and enabled.
- Layouts are grouped by the exact current monitor environment.

## Install

Use the pinned Node version first:

```bash
fnm use 24.14.0
```

If `fnm` is configured to read [.node-version](/home/louis/Code/github/gnome-apps-layout/.node-version), `fnm use` from the repo root is enough.

Install the CLI dependencies:

```bash
pnpm install
```

Install the extension into GNOME Shell's local extensions directory:

```bash
mkdir -p ~/.local/share/gnome-shell/extensions
ln -sfn /home/louis/Code/github/gnome-apps-layout/extension ~/.local/share/gnome-shell/extensions/apps-layout@louisroche.dev
gnome-extensions enable apps-layout@louisroche.dev
```

If you prefer a plain directory instead of a symlink:

```bash
mkdir -p ~/.local/share/gnome-shell/extensions/apps-layout@louisroche.dev
rsync -a --delete /home/louis/Code/github/gnome-apps-layout/extension/ ~/.local/share/gnome-shell/extensions/apps-layout@louisroche.dev/
gnome-extensions enable apps-layout@louisroche.dev
```

If the extension was already enabled, reload it with:

```bash
gnome-extensions disable apps-layout@louisroche.dev
gnome-extensions enable apps-layout@louisroche.dev
```

If GNOME Shell does not recognize the extension yet, log out and back in. In this Wayland session, newly added unpacked extensions were not discovered until a full session refresh.

If the extension is discovered but a newly added menu item or code path does not show up after a disable/enable cycle, log out and back in again. In practice, GNOME Shell sometimes kept an older module instance alive across extension reloads.

## Usage

The panel icon is the primary UI. It shows:

- the current monitor environment
- `Launch Apps`
- `Refresh`
- `Capture as Default`
- `Capture As...`
- `Add Focused Window To...`
- `Restore Default`
- a `Layouts` submenu for named layouts in the current environment, listing the apps saved in each layout with their monitor, workspace, and size, maximize, or fullscreen state. A filled dot marks apps that currently have an open window, which are the ones a restore would move.

Use `Refresh` after monitors are added or removed to force the extension to re-read the current environment without changing any saved layout JSON.

Use `Add Focused Window To...` to update only the focused app's saved position in the default or another existing layout. The captured entry includes its geometry, monitor, workspace, and maximize and fullscreen state. Layouts match by app class, so restoring it still applies that state to every open window from the same app.

A restore moves each window step by step and waits for GNOME Shell to report that each step has landed before starting the next one, because on Wayland the app has to acknowledge every resize. Every restore logs a restore ID plus structured window state to the GNOME Shell journal, including any step that did not settle before its timeout. For a live view while reproducing:

```bash
journalctl /usr/bin/gnome-shell -f | grep "Apps Layout restore"
```

To inspect a recent restore after the fact:

```bash
journalctl /usr/bin/gnome-shell --since "10 minutes ago" | grep "Apps Layout restore"
```

If the verified post-restore state still differs from the saved target, Apps Layout shows a GNOME notification with the restore ID and a `journalctl` command you can reuse for debugging.

If you want detailed phase-by-phase logging, enable restore debug mode by creating this flag file:

```bash
mkdir -p ~/.config/apps-layout
touch ~/.config/apps-layout/debug-restore
```

Disable it by removing the file:

```bash
rm -f ~/.config/apps-layout/debug-restore
```

When debug mode is enabled, the journal also includes a `step` event for every step of every window (`clear-fullscreen`, `clear-maximize`, `geometry`, `maximize`, `fullscreen`, or `move-to-monitor` for windows that stay maximized or become fullscreen), with whether it settled, how long it took, and the window state at that point.

`Launch Apps` currently launches a fixed set of apps:

- Cursor
- GNOME Terminal
- Firefox
- Slack
- Obsidian

Use the default layout file:

```bash
pnpm capture
pnpm restore
```

In the CLI, `capture` and `restore` operate on the default layout for the current monitor environment. If the extension reports an error, such as no default layout for this environment, the CLI prints it and exits with status 1.

Use a custom layout file:

```bash
pnpm tsx src/cli.ts --layout /tmp/layout.json capture
pnpm tsx src/cli.ts --layout /tmp/layout.json restore
```

Build the CLI:

```bash
pnpm build
```

Run tests:

```bash
pnpm test
```
