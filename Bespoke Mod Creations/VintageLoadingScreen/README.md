# Vintage Loading Screen

A client-side mod for **Vintage Story (1.22.0)** that replaces the plain connection/world-loading dialog with an atmospheric, informative loading screen.

## Features

- **Live 6-Stage Progress Tracking**: Tracks real client loading phases (`Connecting` -> `World Data` -> `Mods & Assets` -> `Shapes & Colors` -> `Texture Atlas` -> `Entering World`) with smooth progress interpolation and a milestone strip.
- **World & Server Details**: Displays whether you are loading Singleplayer or Multiplayer, the world/server name, playstyle, seed/host, elapsed time, mod count, and bytes received.
- **Rotating Survival Tips & Lore**: Curated Vintage Story survival, metallurgy, agriculture, crafting, exploration, temporal, and lore tips with smooth fade transitions (`Space` / `Right Arrow` or click the tip card to advance).
- **Custom Background Support**: Drop any `.png`, `.jpg`, `.jpeg`, `.webp`, or `.bmp` screenshots into `VintagestoryData/ModConfig/VintageLoadingScreen/backgrounds/` to rotate your own screenshots with a subtle Ken Burns zoom and vignette. When empty, a procedural atmospheric backdrop with an animated temporal astrolabe is rendered.
- **4 Built-in Themes**: `RustAmber` (default), `TemporalTeal`, `SeraphGold`, `DeepSlate`.
- **Toggleable Log Drawer**: Click **Show Logs** (or press `L`) at any time to view the vanilla connection log output, and click **Hide Logs** to return to the loading screen.
- **Pure Client-Side**: `requiredOnServer: false` — works in Singleplayer and on any Multiplayer server.
- **Instant Frame-1 Loading (via `DOTNET_STARTUP_HOOKS`)**: When launched through **Vintage Story Mod Manager (VMM)**, VMM automatically sets `DOTNET_STARTUP_HOOKS` so the enhanced loading screen appears immediately on the very first frame when selecting a world. For standalone desktop launches, you can optionally set `DOTNET_STARTUP_HOOKS` to the path of `VintageLoadingScreen.dll` (otherwise it falls back to hooking during `StartPre`).

## Installation

Copy `VintageLoadingScreen_v1.0.0.zip` into your Vintage Story `Mods` folder (e.g., `%APPDATA%\VintagestoryData\Mods\`), or import it through Vintage Story Mod Manager.

## Configuration

On first launch into a world, a config file is created at:
`%APPDATA%\VintagestoryData\ModConfig\vintageloadingscreen.json`

```json
{
  "Enabled": true,
  "Theme": "RustAmber",
  "ShowTips": true,
  "TipIntervalSeconds": 7.5,
  "ShowProgressPercentage": true,
  "ShowStageChecklist": true,
  "ShowWorldDetails": true,
  "ShowElapsedAndStats": true,
  "CustomBackgroundsFolder": "VintageLoadingScreen/backgrounds",
  "BackgroundRotationSeconds": 12.0,
  "BackgroundDimOpacity": 0.56,
  "CustomTips": []
}
```

## Controls (During Loading)

- `Space` / `Right Arrow` or click the tip card: **Next Tip**
- `L` or click **Show Logs**: **Toggle Vanilla Log Drawer**
- `Esc` or click **Cancel**: **Cancel Connection / Return to Menu**

## Building from Source

```powershell
.\build.ps1
```

Outputs `VintageLoadingScreen_v1.0.0.zip` into the parent `Bespoke Mod Creations` folder.
