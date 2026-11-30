# Changelog

All notable changes to Vintage Mod Manager (VMM) will be documented in this file.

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
