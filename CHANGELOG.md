# Changelog

All notable changes to Vintage Mod Manager (VMM) will be documented in this file.

## [2.1.0] - 2026-12-21

> **Stable Release** — Promoted from `2.1.0-beta.1` with mod order sorting, full macOS support, and universal macOS OTA auto-updates.

### ✨ New Features
- **Mod Order Sorting (#30)**: Sort installed mods in ascending or descending order by **Name**, **Recently Updated**, or **Recently Installed** directly from the **Installed Mods** toolbar.
  - Backed by filesystem timestamps (`updatedAt` from `meta.modified()` and `installedAt` from `meta.created()` with fallback to `meta.modified()`), so sorting works immediately for all already-installed mods with zero migration.
  - Defaults to **Name (A–Z)**; switching to a date sort defaults to **newest first** (`desc`).
  - Selected sort mode and direction persist across restarts via `localStorage`.
  - Displays a subtle relative timestamp badge (e.g., `Updated 2h ago`, `Installed 3d ago`) with the full local date/time tooltip when sorting by date.
- **Full macOS Support**: VMM now runs natively as a first-class macOS application alongside Windows.
  - **Automatic path detection**: Detects `/Applications` and `~/Applications` installs of `Vintage Story.app` and `Vintagestory.app` (both flat root bundle layout and `Contents/MacOS/`), plus `~/Library/Application Support/VintagestoryData` and `~/.config/VintagestoryData`.
  - **Server detection**: `detect_server_exe` locates `VintagestoryServer` alongside the client binary and across macOS application directories.
  - **OS-aware UI & errors**: Settings, Profile Settings, and Onboarding file pickers, labels, and placeholders adapt to macOS (`Vintagestory`, `/Applications/Vintage Story.app/Vintagestory`) vs Windows (`Vintagestory.exe`, `C:\...\Vintagestory\Vintagestory.exe`).
- **macOS Universal OTA Auto-Updates**:
  - Release workflow now builds and publishes **`VMM-macos-universal.zip`** (supporting both **Apple Silicon `arm64`** and **Intel `x86_64`** Macs) with a dedicated **`SHA256SUMS-macos.txt`** checksum manifest.
  - In-app updater verifies SHA-256 checksums, extracts `.app` bundles with `ditto` to preserve symlinks and permissions, performs an atomic swap with `.bak` rollback, clears `com.apple.quarantine` on the updated bundle, and relaunches automatically.
  - Falls back to opening `.dmg` assets when available for stable releases.

### 🎨 UI / UX Polish
- **Animated Sort Dropdown**: Replaced the native `<select>` with a custom animated popover menu featuring smooth fade/scale/slide transitions, rotating chevron, frosted backdrop (`backdrop-blur-md`), active amber highlight with checkmark, click-outside/`Escape` dismissal, and tactile press feedback on the asc/desc toggle button.
- **Toolbar Responsive Wrapping**: Added `flex-wrap`, `min-w-0`, and `shrink-0` constraints to the **Installed Mods** toolbar so search, filter tabs, sort dropdown, and action buttons wrap cleanly without overlapping on narrower windows.

### 🛠️ CI & Branch Workflow
- **Dedicated `beta` Branch**: Established `beta` for development and prerelease OTA builds (`vX.Y.Z-beta.N`) while keeping `main` for stable live releases (`vX.Y.Z`).
- **Release Tag Policy Guard**: Added branch verification to `.github/workflows/release.yml` so stable tags must originate from `main` and prerelease tags must originate from `beta` or `main`.
- **Dependabot Targeting**: Updated `.github/dependabot.yml` so dependency update PRs target `beta` first.

## [2.0.1] - 2026-12-17

### 🐛 Bug Fixes
- **Update All game version filtering (#29)**: `check_mod_updates` now filters ModDB releases by the active profile's or global settings' configured Vintage Story game version instead of unconditionally picking the latest release. Prevents **Update All** from installing mod versions built for newer incompatible Vintage Story releases (e.g., `1.23.0+` when running `1.22.7`).

## [2.0.0] - 2026-12-08

### 🔒 Security
- **dompurify 3.4.18 → 3.5.1**: patches the HIGH-severity nested-form sanitization bypass (GHSA-hrxw-jjj6-2g2j / CVE-2026-144292).
- **cookie 0.18.2 → 0.18.3**: patches GHSA-8wcq-xq25-7fhm / CVE-2026-140014.
- **glib 0.18.5 → 0.22.11**: patches the `VariantStrIter` iterator unsoundness (GHSA-wrw7-89jp-8q8g) via a gtk/atk 0.19 refresh (non-Windows targets).
- All three open GitHub Dependabot alerts resolved; a clean `npm ci` now reports **0 vulnerabilities**.

### 📦 Dependencies
- **Vite 6 → 8** with **@vitejs/plugin-react 6.3.1**: the Rolldown-based upgrade announced in the 1.4.0 notes is now actually committed to the manifests (previously only present in local installs).
- **TypeScript 5 → 7**: adds `src/vite-env.d.ts` so CSS side-effect imports pass TypeScript 7's new TS2882 check.
- **rand 0.8 → 0.10**: `thread_rng()` → `rng()` across all 8 call sites.
- **base64 0.22 → 0.23** and **dirs 6 → 7**.
- **@tauri-apps npm packages aligned with the Tauri crates**: api/cli → 2.13.0, plugin-dialog → 2.9.0 (plugin-opener 2.7.3 already matched). The full `cargo update` moved the Rust crates; `tauri build` enforces npm↔crate major/minor parity, so the JS side had to follow.

### 🛠️ CI & Maintenance
- Release workflow actions modernized: `actions/checkout` v7.0.1, `actions/setup-node` v7.2.0, `tauri-apps/tauri-action` v1.0.0.
- The **2.0.0** major reflects the breaking major-version dependency jumps above; no user-facing behavior changes ship in this release.
- Verified before tagging: clean-install `npm ci` + production build and `cargo check` both green.

## [1.4.0] - 2026-12-06

### 🚀 Performance
- **Build System Upgrade**: Migrated from Vite 6 to **Vite 8** with **Rolldown** integration. Frontend build times reduced by ~75% (from ~2s to ~380ms).

### 📦 Dependencies
- Upgraded `lucide-react` to 1.77.0.
- Upgraded `url` to 2.5.9.
- Upgraded `zip` crate to 9.8.1 (resolving RUSTSEC-2026-0369 and RUSTSEC-2026-0367).
- Removed redundant `@types/dompurify`.

### 🛠️ Maintenance
- Fixed CI release workflow tag resolution to ensure stable releases publish directly to the live release feed.
- Fully synchronized application versioning across all frontend and backend targets.

## [1.3.1] - 2026-12-05

### Security
- Fixed critical zip vulnerabilities (RUSTSEC-2026-0369 & RUSTSEC-2026-0367) by upgrading `zip` crate to 9.8.1.
- Resolved potential privilege escalation risks during mod archive extraction.

### Bug Fixes
- Fixed compatibility issues with `zip` 9.x API in several core services (dependencies, launcher, local_mods, modpack, and settings).

## [1.3.0] - 2026-12-03

### Fixed
- **Mod DB Detail Parsing (#17)**: Handled `null` values in `tags`, `modidstrs`, and `name` fields from the Mod DB API so viewing mod details no longer fails on mods with null tag entries.
- **Exact Mod Versions in Shared Modpacks**: Modpack imports now always download and match the exact mod versions specified in the shared modpack manifest, even when mods are not explicitly pinned.

## [1.3.0-rc.1] - 2026-12-01

### Fixed
- **Lenient `modinfo.json` Parsing & Mod Version Detection (#16)**: Matched Vintage Story's lenient JSON handling when scanning mod `.zip` archives and checking Mod DB dependencies—supporting case-insensitive JSON keys (`Version`, `ModID`, `Name`, etc.), trailing commas, comments, UTF-8/UTF-16 BOMs, unescaped control characters, and case-insensitive/backslash zip paths. Mods such as *Electrical Progressive*, *Genelib*, *Chiseled Block Retention*, *Plains and Valleys*, and *Material Needs* now display their actual installed versions, resolve cleanly on Mod DB, and no longer show false update prompts.

## [1.3.0-beta.4] - 2026-12-01

### Improved
- **Multi-Mod Early Startup Hook Injection (`DOTNET_STARTUP_HOOKS`)**: Generalized VMM's game launcher to auto-discover multiple enabled bespoke startup-hook mods (supporting both **Vintage Loading Screen** and **True Borderless Fullscreen**, unpacked folders or `.zip` archives), stage their DLLs into `Cache/vmm-startup-hooks/`, and chain them together in `DOTNET_STARTUP_HOOKS` for Frame-1 activation before Vintage Story's main window opens.

## [1.3.0-beta.3] - 2026-11-30

### Improved
- **Formatted Markdown Update Changelogs**: Rendered GitHub release notes with formatted headings, nested bullet/numbered lists, **bold**/italic emphasis, inline code pills, and clickable external links in both the **What's New** update modal and **Settings → VMM Updates**.

## [1.3.0-beta.2] - 2026-11-30

### Added
- **3-Tab Multiplayer Hub (`Servers`, `P2P Co-op`, `Dedicated Server`)**: Reorganized Multiplayer into dedicated tabs with live active-status and online-player indicator pills.
- **Saved Servers & Profile-Linked Direct Join**: Bookmark servers with linked VMM profiles and optional modpack sync URL/`vmm1:` codes, launch with 1-click **Switch & Play** or **Sync Pack**, and connect/bookmark from the **Direct Connect** bar.
- **Smart P2P Invite Sync**: Paste a host's Full Invite (`vmm-p2p:` + `vmm1:`) to preview missing mods and **Sync Mods & Connect** into a reused `<PackName> (Co-op)` profile in one step.
- **Dedicated Server Admin & Live Players**: Live online-player tracking parsed from server logs, clickable player chips, quick admin controls (**Save World**, **List Players**, **Set Day**, **Op**, **Whitelist**, **Kick**), **Restart Server**, and **Open Server Folder**.
- **External Server Mod Bundle Exporter**: Audits Universal/Server/Client-only mods and exports server-compatible mods (plus optional `ModConfig/` files and `server-modlist.txt`) as a `.zip` or directly into a target server folder.

## [1.3.0-beta.1] - 2026-11-30

### Added
- **Opt-In Beta Release Channel**: Added an **Opt in to Beta Releases** toggle in Settings (`VMM Updates`) so users can opt into GitHub Prerelease builds with SemVer-ordered update checks, `BETA` badges across the update banner, Settings card, and changelog modal, and one-click `Update & Restart` support.
- **Profile Snapshots & Rollback**: Added offline deduplicated profile snapshots (manual and automatic before Update All, Modpack Import/Sync, and Rollback) with retention settings, preview/restore modal, and snapshot cloning/export.

## [1.2.7] - 2026-11-30

### Added
- **Opt-In Beta Release Channel**: Added an **Opt in to Beta Releases** toggle in Settings (`VMM Updates`) so users on stable releases can opt into GitHub Prerelease builds with SemVer-ordered update checks, `BETA` badges, and one-click `Update & Restart` support.
- **Profile Snapshots & Rollback**: Added offline deduplicated profile snapshots (manual and automatic before Update All, Modpack Import/Sync, and Rollback) with retention settings, preview/restore modal, and snapshot cloning/export.

## [1.2.6] - 2026-11-30

### Fixed
- **Preserved remaining mod updates after updating a mod (#15)**: Cached checked mod-update metadata in the Rust backend across `list_local_mods` rescans and recomputed `updateAvailable` against each mod's current on-disk version, so updating, toggling, or refreshing a single mod no longer clears remaining updates in the Updates tab.

### Added
- **Update All button with bulk-update safety confirmation**: Added an **Update All** button in the Installed Mods toolbar with a hover warning tooltip and click-to-confirm popover warning that updating many mods at once can introduce version mismatches or break a modpack.
- **Animated mod update confirmation**: Updating a mod now transitions smoothly through `Update to vX.X.X` → `Updating...` → green `Updated` in both the changelog modal and mod row badges.
- **Priority sorting in All view**: Mods with available updates are pinned alphabetically to the top of the **All** filter, followed alphabetically by the rest of your installed mods.

## [1.2.5] - 2026-11-21

### Added
- **Smart fuzzy & relevance-ranked search**: Local Rust search engine and frontend scorer supporting normalized/compact text, CamelCase/acronym splitting, out-of-order tokens, and typo tolerance.
- **Clickable installed mods**: Click any installed mod to open `ModDetailDrawer` with its Mod DB page, releases, and dependencies.
- **Game Logs & Crash Assistant**: New Logs tab with category/severity/text filtering, 4 MB tail reading, draggable splitter, and automatic crash/error suspect attribution with one-click Disable/View actions.
- **5 Vintage Story-inspired themes**: Forge Ember, Temporal Rift, Seraph Light, Rustworks, and Redwood Forest with live preview/switching in Settings and Onboarding.
- **App update changelogs & refreshed onboarding**: Added in-app changelog modal from the update banner and updated onboarding highlights.
- **Developer Mode**: Click the Settings nav button 9 times to unlock internal developer tools.
