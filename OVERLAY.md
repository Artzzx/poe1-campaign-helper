# Desktop overlay

Run the campaign helper as a small always-on-top overlay on top of Path of
Exile, so you can follow the route without a second screen.

- **Current step + next few steps**, with the current act's progress
- **Zone layout for the zone you're in** (images + notes from the act guides)
- **Auto-advance**: reads the game's `Client.txt` and ticks steps as you load
  into zones
- **Global hotkeys** to complete / undo steps without alt-tabbing
- **Click-through lock** so the overlay never eats your clicks
- Never steals focus from the game (Windows)
- Shares progress and build import with the full guide (tray → *Open full guide*)

> **Set PoE to _Windowed Fullscreen_** (Options → Graphics → Display Mode).
> In exclusive *Fullscreen* the game draws over every window, so no overlay
> can appear.

## Run it

```bash
npm install
npm run overlay          # builds the web app, starts the overlay
npm run overlay:dev      # hot-reload dev mode (vite + electron)
npm run overlay:dist     # Windows installer + portable .exe → overlay/release/
```

`overlay:dist` must run on Windows (or use the **Build overlay (Windows)**
GitHub Action, which uploads the `.exe` files as a build artifact).

## Hotkeys

| Default | Action |
| ------- | ------ |
| `Alt+X` | Complete current step |
| `Alt+Z` | Previous step (undoes a whole auto-advance in one press) |
| `Alt+C` | Show / hide zone layout |
| `Alt+L` | Lock / unlock (click-through) |
| `Alt+V` | Show / hide overlay |

Global hotkeys are consumed by the overlay, so the game won't see them.
Change them in the tray menu → **Settings file (hotkeys)…**, then
**Reload settings**. Values use
[Electron accelerator syntax](https://www.electronjs.org/docs/latest/api/accelerator)
(e.g. `Control+Shift+D`, `F7`, `num5`). Conflicts are shown in the overlay's
settings panel.

## Using it

- **Move**: drag the header. **Resize**: drag the bottom-right corner.
- **Lock** (padlock icon or `Alt+L`) once it's placed: clicks then go
  straight through to the game. Unlock with the hotkey or the tray menu.
- **Gear icon**: background opacity, text size, number of upcoming steps,
  auto-advance on/off, Client.txt location.
- The overlay has no taskbar button; it lives in the **system tray**.

## Auto-advance (Client.txt)

Every time you load a zone, PoE writes
`Generating level N area "<area id>"` to `logs/Client.txt`. The overlay
matches that id against the route's `➞ zone` / waypoint / logout steps:

- Entering a zone the route sends you to ticks every step before it. The
  "go to X" step itself is ticked only when it's pure travel; a step like
  "➞ Arena, kill boss" stays current.
- Towns only count when they are the **next** place on the route, so
  detours to sell or portal home don't skip anything.
- It only looks 15 steps ahead and never ticks anything on startup.
- `Alt+Z` right after an auto-advance reverts the whole jump.

The path is auto-detected for the standalone client, Steam and Epic default
installs. Otherwise: tray → **Choose Client.txt…** (it's in the game's
`logs` folder).

The overlay only *reads* the log the game writes for itself, and hotkeys
only act on the overlay, never on the game. That's the same model as
widely used tools (Awakened PoE Trade, Exile-UI).

## Path of Exile 2

Tray icon → **Game → Path of Exile 2** switches the overlay to the PoE2
guide (and back). Each game keeps its own Client.txt path and progress.

**Campaign (Acts 1–4).** Objectives for the zone you're in, with rewards
and notes. Data: ExileCompass's campaign files (see
`web/src/poe2/data/ATTRIBUTION.md`). Auto-advance uses three log signals:

- `[SCENE] Set Source [Zone]`: entering a zone ticks everything before it.
  Towns only count when they're the next stop, so selling or portalling
  home never skips anything. Going back to an earlier zone does nothing.
- NPC lines (`Una: …`, `The Rust King: Usurper!`): 66 objectives have
  dialogue anchors, so progress also moves *inside* a zone.
- `Alt+Z` right after an auto-advance undoes the whole jump.

Gear icon → **Zone** jumps to any zone if you start mid-campaign.
League-mechanic objectives are hidden by default (they go stale every
league); toggle them in settings.

**Build.** Gear icon → Build:

- **`.build` files** (GGG's official format) from
  `Documents/My Games/Path of Exile 2/BuildPlanner` are listed directly.
  Download them from poe.ninja (character → Build Planner) or Mobalytics
  guides (Build Planner Export). Gems and gear unlock by your character
  level (`level_interval`), read from Client.txt level-ups; the next few
  unlocks are listed with their level.
- **Path of Building 2 codes**: paste the export code. Skill sets become
  stages (guides often name them per act); pick one in the build panel.
  PoB codes have no per-level timing, so everything in the set shows.

New gems are marked green until you click them (= socketed). `Alt+C`
toggles the build panel. If several characters level up in your log
(party play), pick yours under **Character**.

**When 1.0 lands (2026-12-11):** Acts 5–6 replace the Interludes. Copy the
updated campaign files from ExileCompass (see ATTRIBUTION.md), add
`act5.json`/`act6.json` in `web/src/poe2/campaign.ts`, and check that
Acts 1–4 didn't change.

## How it's built

```
overlay/                Electron shell (own workspace: no runtime deps)
  main.cjs              windows, tray, hotkeys, app:// protocol, settings
  preload.cjs           the small `window.overlay` API the page can call
  client-log.cjs        Client.txt tailer
web/src/containers/Overlay/   the compact overlay view (route #/overlay)
web/src/overlay/              bridge typings + per-zone layout parser
web/src/containers/OverlayPoe2/   PoE2 overlay view (route #/overlay-poe2)
web/src/poe2/                 campaign model + matcher, build import, data/
```

- The web app is built with `vite build --mode overlay` into
  `web/dist-overlay` (same app, no PWA service worker) and served inside
  Electron from `app://bundle/…`. That gives a fixed origin, so
  localStorage progress persists across restarts.
- The overlay view also works in a normal browser at `#/overlay` (no hotkeys
  or auto-advance there). Handy on a phone or tablet.
- Settings live in `%APPDATA%\PoE Campaign Overlay\overlay-settings.json`.
