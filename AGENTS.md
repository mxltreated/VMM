# Vintage Mod Manager (VMM) — Workspace Guidelines

## Release & GitHub Actions Workflow
When releasing or bumping a VMM version:
1. Update the version consistently in all 6 locations:
   - `package.json` (`"version"`)
   - `src-tauri/Cargo.toml` (`version`)
   - `src-tauri/tauri.conf.json` (`"version"` and window `"title"`)
   - `src/components/Sidebar.tsx`
   - `src/components/OnboardingModal.tsx`
   - `src/App.tsx` (footer)
2. Update `CHANGELOG.md` with a `## [<version>] - YYYY-MM-DD` section summarizing user-facing changes (`.github/workflows/release.yml` extracts it automatically into the GitHub Release notes, with a git-commit fallback).
3. Verify before committing:
   - Run `npm.cmd run build` (`tsc && vite build`)
   - Run `cargo test --manifest-path src-tauri\Cargo.toml`
4. Commit and push to `main`, then **always create and push the `v<version>` tag** (`git tag v<version>; git push origin v<version>`) so `.github/workflows/release.yml` builds and publishes the GitHub Release.
5. Keep untracked local folders such as `Bespoke Mod Creations/` out of VMM release commits unless explicitly requested.

### Beta / Prerelease Builds
- Use SemVer prerelease versions such as `1.3.0-beta.1` (tag `v1.3.0-beta.1`) across all 6 version locations and `CHANGELOG.md` (`## [1.3.0-beta.1] - YYYY-MM-DD`).
- `.github/workflows/release.yml` automatically sets `prerelease: true` for any tag containing `-`, keeping beta builds hidden from stable users (`/releases/latest`) and visible only to users who enable **Opt in to Beta Releases** (`/releases?per_page=20`, SemVer-ordered).
- Note: WiX MSI rejects non-numeric SemVer prerelease suffixes (`-beta.1`, `-rc.1`), so `.github/workflows/release.yml` passes `--bundles nsis` for prerelease tags (building NSIS + standalone `VMM-windows-x64.zip` used by the in-app updater) while keeping both NSIS and MSI on stable releases.
- When adding a new field to `AppSettings`, update both `impl Default for AppSettings` in `src-tauri/src/models.rs` and the initial `AppSettings { ... }` struct in `load_settings` (`src-tauri/src/services/settings.rs`).

## Themes & UI Cohesiveness
- Avoid introducing new unmapped hardcoded dark hex backgrounds (`bg-[#...]`, `via-[#...]`, `to-[#...]`).
- Any new surface, opacity variant, or gradient stop must be wired to the `--vmm-*` CSS custom properties in `src/index.css` and verified for legibility in **Seraph Light** (`[data-theme="seraph-light"]`).

## Windows PowerShell Commands
- Use `npm.cmd` instead of `npm` (execution policy blocks `npm.ps1`).
- Chain commands with `;` instead of `&&` in PowerShell.
