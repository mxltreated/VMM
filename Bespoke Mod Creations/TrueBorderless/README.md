# True Borderless Fullscreen

A pure client-side mod for **Vintage Story** that adds a **Borderless Fullscreen** option (`mode = 4`) to the Graphics Settings **Window Mode** dropdown, properly filling the entire active monitor (including over the Windows taskbar) while preserving instant Alt-Tab behavior and multi-monitor positioning.

## Why It Exists

Vintage Story's built-in *Maximized Borderless* option hides the window border and calls `GLFW.MaximizeWindow`, which on Windows either leaves the window at its previous windowed dimensions without a title bar or limits it to the desktop work area above the taskbar.

**True Borderless Fullscreen** leaves the vanilla options untouched and adds a dedicated **Borderless Fullscreen** option that:
- Queries the exact bounds of the monitor containing the game window (Win32 `MonitorFromWindow` / `GetMonitorInfo`, with OpenTK/GLFW fallback).
- Restores from exclusive fullscreen if needed, disables `AutoIconify` (so Alt-Tab doesn't minimize the window), hides window decorations, and sizes/positions the window to cover the entire monitor rectangle.
- Saves your previous windowed location and size so switching back to **Windowed** restores your window cleanly.
- Protects `GameWindowMode` and windowed `ScreenWidth` / `ScreenHeight` during resize events so the game does not reset your mode back to Windowed.

## Installation

Copy `TrueBorderless_v1.0.0.zip` into your Vintage Story `Mods` folder (e.g., `%APPDATA%\VintagestoryData\Mods\`), or import it through **Vintage Story Mod Manager**.

Then open **Settings → Graphics → Window Mode** and select **Borderless Fullscreen**.

## Frame-1 Startup Behavior (VMM vs. Standalone)

Vintage Story normally only loads C# code mods once you enter a world.

- **With Vintage Story Mod Manager (VMM):** VMM automatically injects the startup hook via `DOTNET_STARTUP_HOOKS` when you click Play — **Borderless Fullscreen** works on Frame 1 at boot and in the Main Menu with no extra setup.
- **Standalone (without VMM):** By default, the mod does **not** touch files in your Vintage Story install directory (`"AutoInstallStartupHook": false` in `VintagestoryData/ModConfig/trueborderless.json`). On a normal launch it activates as soon as you enter a world.
- **Opt-In Standalone Frame-1 Boot:** If you launch without VMM and want Frame-1 Borderless Fullscreen on subsequent launches from the desktop shortcut, run this client command in-game:
  - `.trueborderless install-hook` — Stages `TrueBorderless.dll` into `VintagestoryData/ModData/TrueBorderless/`, creates a backup of `Vintagestory.runtimeconfig.json`, and registers `STARTUP_HOOKS` scoped exclusively to Vintage Story. (Or set `"AutoInstallStartupHook": true` in `ModConfig/trueborderless.json`.)
  - `.trueborderless remove-hook` — Opts back out and removes the `STARTUP_HOOKS` entry from `Vintagestory.runtimeconfig.json`.
  - `.trueborderless status` — Displays active mode, how the mod was loaded this session, and hook registration status.

> **Self-healing safety:** If you ever delete or disable `TrueBorderless` in `Mods/`, the startup hook detects this before applying any patches and automatically removes its `STARTUP_HOOKS` entry from `Vintagestory.runtimeconfig.json`.

## Building from Source

```powershell
.\build.ps1
```

Outputs `TrueBorderless_v1.0.0.zip` into the parent `Bespoke Mod Creations` folder.
