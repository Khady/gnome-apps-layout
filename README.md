# Apps Layout

`apps-layout` is a local GNOME Shell extension for Fedora GNOME on Wayland. It captures and restores app-based layout state directly from GNOME Shell so it can preserve Tactile-managed layouts more faithfully than a geometry-only tool.

## Constraints

- It only acts on windows that already exist.
- It matches by app class, not window title.
- If several windows belong to the same app, they are all restored to the same saved state and overlap exactly.
- Only top-level application windows are captured and restored. Dialogs and other windows with a parent are left alone.
- Windows on all workspaces, including windows on secondary monitors when workspaces only exist on the primary monitor, are saved with workspace `-1` and keep that state on restore.
- A fullscreen window is saved as fullscreen on its monitor. GNOME Shell does not expose the size it had before going fullscreen, so restoring a fullscreen entry only makes the window fullscreen on that monitor and leaves its maximize state as it is.
- Layouts saved before fullscreen was tracked restore those windows as normal windows the size of the monitor. Capture them again to save them as fullscreen.
- With dynamic workspaces, restoring to a workspace that does not exist yet creates it. GNOME Shell still removes workspaces that end up empty, so a window can land on a lower workspace than the saved one.
- Layouts are grouped by the exact current monitor environment.
- Layouts are stored in `~/.config/apps-layout/layout.json`, and settings such as the apps to launch in `~/.config/apps-layout/config.json`.

## Install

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
- `Restore Default`
- `Restore on Screen Change`
- a `Layouts` submenu for named layouts in the current environment, listing the apps saved in each layout with their monitor, workspace, and size, maximize, or fullscreen state. A filled dot marks apps that currently have an open window, which are the ones a restore would move.
- `Align Windows of Focused App`
- `Capture as Default`
- `Capture As...`
- `Add Focused Window To...`
- `Launch Apps`
- `Edit Apps to Launch…`

The menu re-reads the monitors and the layout file every time it opens, so it always reflects the current environment.

## Automatic restore

When screens are plugged in or unplugged, GNOME moves the windows of a removed screen to the primary screen, keeping their size. When the screen comes back, GNOME only moves back the windows it remembers being on it, to the same relative position and with their current size. On Wayland it rarely remembers windows that an app, an extension such as Tactile, or this extension placed, so most windows stay where they were moved to.

With `Restore on Screen Change` on (the default), Apps Layout restores the default layout of the new set of screens about 2 seconds after the screens stop changing. Nothing happens if no layout is saved for that set of screens or none of its apps are open. A monitor change that ends with the same screens as before, such as resuming from suspend, does not trigger a restore, so it never undoes an arrangement you made since. GNOME Shell turns extensions off while the session is locked, so screens that change then are handled about 2 seconds after you unlock. The switch is saved as `autoRestore` in `~/.config/apps-layout/config.json`.

To set it up, capture a default layout once for each set of screens you use: arrange your windows while docked and use `Capture as Default`, then do the same with only the laptop screen.

Use `Align Windows of Focused App` to give every window of the focused app the focused window's monitor, workspace, geometry, and maximize and fullscreen state, so they all overlap exactly. GNOME Shell has no built-in way to do this. It saves nothing to the layout file.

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

`Launch Apps` launches the apps listed in `~/.config/apps-layout/config.json`, by desktop file ID:

```json
{
  "autoRestore": true,
  "launchApps": [
    "org.mozilla.firefox.desktop",
    "com.slack.Slack.desktop"
  ]
}
```

`Edit Apps to Launch…` opens that file in your default text editor, creating it first with the built-in list (Cursor, GNOME Terminal, Firefox, Slack, Obsidian) if it does not exist. Desktop file IDs are the file names in `/usr/share/applications`, `~/.local/share/applications`, or `/var/lib/flatpak/exports/share/applications`. Apps that cannot be found are listed in a notification.

## Tests

The tests cover the restore logic and the menu model, and need no dependencies. With the Node version from [.node-version](/home/louis/Code/github/gnome-apps-layout/.node-version):

```bash
node --test
```
