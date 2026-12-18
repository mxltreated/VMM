import { useState } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import {
  Bug,
  Check,
  Copy,
  Download,
  FolderOpen,
  HardDrive,
  History,
  Loader2,
  Lock,
  Palette,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Terminal,
  Trash2,
  Wand2,
} from 'lucide-react';
import { api } from '../api/tauri';
import { MarkdownNotes } from './MarkdownNotes';
import { formatSnapshotBytes } from '../utils/snapshots';
import { applyTheme, resolveThemeId, THEME_PRESETS } from '../utils/themes';
import type { AppSettings, AppUpdateInfo, SnapshotStorageStats } from '../types';

interface SettingsViewProps {
  settings: AppSettings;
  snapshotStats: SnapshotStorageStats | null;
  onSaveSettings: (next: AppSettings) => Promise<void>;
  onRefreshSnapshotStats: () => Promise<void>;
  onOpenOnboarding: () => void;
  onResetOnboarding?: () => Promise<void> | void;
  onRefreshMods?: () => Promise<void> | void;
  devMode?: boolean;
  onDisableDevMode?: () => void;
}

const RETENTION_PRESETS: { label: string; value: number }[] = [
  { label: '5 per profile', value: 5 },
  { label: '10 per profile', value: 10 },
  { label: '20 per profile', value: 20 },
  { label: 'Unlimited', value: 0 },
];

const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent);
const GAME_EXE_LABEL = IS_MAC ? 'Vintagestory' : 'Vintagestory.exe';
const GAME_EXE_PLACEHOLDER = IS_MAC
  ? '/Applications/Vintage Story.app/Vintagestory'
  : 'C:\\...\\Vintagestory\\Vintagestory.exe';

export function SettingsView({
  settings,
  snapshotStats,
  onSaveSettings,
  onRefreshSnapshotStats,
  onOpenOnboarding,
  onResetOnboarding,
  onRefreshMods,
  devMode = false,
  onDisableDevMode,
}: SettingsViewProps) {
  const [gameExePath, setGameExePath] = useState(settings.gameExePath ?? '');
  const [dataPath, setDataPath] = useState(settings.dataPath ?? '');
  const [launchArgs, setLaunchArgs] = useState(settings.launchArgs ?? '');
  const [autoCheckUpdates, setAutoCheckUpdates] = useState(
    settings.autoCheckUpdates ?? false
  );
  const [includeBetaUpdates, setIncludeBetaUpdates] = useState(
    settings.includeBetaUpdates ?? false
  );
  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState(false);
  const [cacheCleared, setCacheCleared] = useState(false);
  const [checkingAppUpdate, setCheckingAppUpdate] = useState(false);
  const [installingAppUpdate, setInstallingAppUpdate] = useState(false);
  const [appUpdateInfo, setAppUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [appUpdateErr, setAppUpdateErr] = useState<string | null>(null);
  const [copiedDiag, setCopiedDiag] = useState(false);
  const [rescanningMods, setRescanningMods] = useState(false);
  const [confirmClearAutoSnapshots, setConfirmClearAutoSnapshots] = useState(false);
  const [clearingAutoSnapshots, setClearingAutoSnapshots] = useState(false);

  const autoSnapshotsEnabled = settings.autoSnapshotsEnabled ?? true;
  const maxAutoSnapshots = settings.maxAutoSnapshotsPerProfile ?? 10;

  const pickExe = async () => {
    const selected = await open({
      multiple: false,
      directory: false,
      title: `Select ${GAME_EXE_LABEL}`,
      filters: [{ name: 'Executable', extensions: ['exe'] }],
    });
    if (typeof selected === 'string') {
      setGameExePath(selected);
    }
  };

  const pickDataDir = async () => {
    const selected = await open({
      multiple: false,
      directory: true,
      title: 'Select VintagestoryData folder',
    });
    if (typeof selected === 'string') {
      setDataPath(selected);
    }
  };

  const handleAutoDetect = async () => {
    const detected = await api.detectPaths();
    if (detected.gameExePath) setGameExePath(detected.gameExePath);
    if (detected.dataPath) setDataPath(detected.dataPath);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveSettings({
        ...settings,
        gameExePath: gameExePath.trim() || null,
        dataPath: dataPath.trim() || null,
        launchArgs: launchArgs.trim() || null,
        autoCheckUpdates,
        includeBetaUpdates,
      });
      setSavedToast(true);
      setTimeout(() => setSavedToast(false), 2000);
    } finally {
      setSaving(false);
    }
  };

  const handleClearCache = async () => {
    await api.clearModDbCache();
    setCacheCleared(true);
    setTimeout(() => setCacheCleared(false), 2000);
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-5 max-w-2xl">
      <form
        onSubmit={handleSave}
        className="p-6 rounded-2xl bg-[#141720] border border-white/[0.06] space-y-6"
      >
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">
            Game, Data &amp; Launch Options
          </h2>
          <p className="text-xs text-zinc-500 mt-1">
            Configure where Vintage Story lives and how it launches.
          </p>
        </div>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300">
              Vintage Story Executable ({GAME_EXE_LABEL})
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={gameExePath}
                onChange={(e) => setGameExePath(e.target.value)}
                placeholder={GAME_EXE_PLACEHOLDER}
                className="flex-1 bg-[#0e1015] border border-white/[0.07] rounded-lg px-3 py-2 text-xs text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/40"
              />
              <button
                type="button"
                onClick={pickExe}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1c202c] hover:bg-white/[0.08] border border-white/[0.07] text-xs text-zinc-200 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Browse</span>
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-zinc-300">
              VintagestoryData Folder
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={dataPath}
                onChange={(e) => setDataPath(e.target.value)}
                placeholder="%APPDATA%\VintagestoryData"
                className="flex-1 bg-[#0e1015] border border-white/[0.07] rounded-lg px-3 py-2 text-xs text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/40"
              />
              <button
                type="button"
                onClick={pickDataDir}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1c202c] hover:bg-white/[0.08] border border-white/[0.07] text-xs text-zinc-200 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Browse</span>
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
              <Terminal className="w-3.5 h-3.5 text-zinc-500" />
              <span>Custom Launch Arguments</span>
            </label>
            <input
              type="text"
              value={launchArgs}
              onChange={(e) => setLaunchArgs(e.target.value)}
              placeholder='--openWorld "My World" --tracelog'
              className="w-full bg-[#0e1015] border border-white/[0.07] rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/40"
            />
          </div>

          <div className="flex items-center justify-between gap-4 pt-1">
            <div>
              <div className="text-xs font-medium text-zinc-200">
                Auto-check for mod updates on startup
              </div>
              <div className="text-[11px] text-zinc-500">
                Checks installed mods against Mod DB cache when the app opens.
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autoCheckUpdates}
              onClick={() => setAutoCheckUpdates((v) => !v)}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                autoCheckUpdates ? 'bg-amber-500' : 'bg-zinc-700'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                  autoCheckUpdates ? 'translate-x-4' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>

        <div className="pt-4 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleAutoDetect}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] text-xs font-medium text-zinc-300 transition-colors active:scale-[0.98] cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              <span>Auto-Detect</span>
            </button>
          </div>

          <div className="flex items-center gap-3">
            {savedToast && (
              <span className="animate-scale-in flex items-center gap-1 text-xs text-emerald-400">
                <Check className="w-3.5 h-3.5" />
                Saved
              </span>
            )}
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold transition-all active:scale-[0.98] cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </div>
      </form>

      {/* Appearance / Themes */}
      <div className="p-6 rounded-2xl bg-[#141720] border border-white/[0.06] space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <Palette className="w-4 h-4 text-amber-400" />
              <span>Appearance</span>
            </h2>
            <p className="text-xs text-zinc-500 mt-1">
              Choose one of the 5 Vintage Story-inspired starter themes. Changes apply immediately.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {THEME_PRESETS.map((preset) => {
            const active = resolveThemeId(settings.theme) === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  applyTheme(preset.id);
                  void onSaveSettings({ ...settings, theme: preset.id });
                }}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer flex flex-col gap-2 ${
                  active
                    ? 'bg-amber-500/[0.08] border-amber-500/40'
                    : 'bg-[#161922] border-white/[0.06] hover:border-white/[0.14]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-zinc-100 truncate">
                    {preset.name}
                  </span>
                  {active && (
                    <Check className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <span
                    className="w-5 h-5 rounded-md border border-black/20"
                    style={{ backgroundColor: preset.swatches.bg }}
                    title="Background"
                  />
                  <span
                    className="w-5 h-5 rounded-md border border-black/20"
                    style={{ backgroundColor: preset.swatches.surface }}
                    title="Surface"
                  />
                  <span
                    className="w-5 h-5 rounded-md border border-black/20"
                    style={{ backgroundColor: preset.swatches.accent }}
                    title="Accent"
                  />
                  <span className="ml-auto text-[10px] text-zinc-500">
                    {preset.isLight ? 'Light' : 'Dark'}
                  </span>
                </div>

                <p className="text-[11px] text-zinc-400 leading-snug">
                  {preset.description}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Profile Snapshots & Rollback */}
      <div className="p-6 rounded-2xl bg-[#141720] border border-white/[0.06] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              <History className="w-4 h-4 text-amber-400" />
              <span>Profile Snapshots</span>
            </h2>
            <p className="text-xs text-zinc-500 mt-1">
              Offline deduplicated backups of mod archives, ModConfig files, and profile settings.
            </p>
          </div>
          {snapshotStats && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0e1015] border border-white/[0.06] text-[11px] text-zinc-300">
              <HardDrive className="w-3.5 h-3.5 text-amber-400" />
              <span>
                {snapshotStats.totalSnapshots} snapshots ({snapshotStats.manualSnapshots} manual,{' '}
                {snapshotStats.autoSnapshots} auto) •{' '}
                {formatSnapshotBytes(snapshotStats.totalDiskBytes)} deduplicated
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-4 pt-1">
          <div>
            <div className="text-xs font-medium text-zinc-200">
              Auto-snapshot before bulk updates &amp; modpack imports
            </div>
            <div className="text-[11px] text-zinc-500">
              Automatically saves a safety snapshot before Update All, Modpack Import/Sync, and Rollback.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoSnapshotsEnabled}
            onClick={() =>
              void onSaveSettings({
                ...settings,
                autoSnapshotsEnabled: !autoSnapshotsEnabled,
              })
            }
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
              autoSnapshotsEnabled ? 'bg-amber-500' : 'bg-zinc-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                autoSnapshotsEnabled ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="space-y-2 pt-1">
          <div className="text-xs font-medium text-zinc-300">
            Auto-Snapshot Retention (Manual snapshots are never auto-deleted)
          </div>
          <div className="flex flex-wrap gap-1.5">
            {RETENTION_PRESETS.map((preset) => {
              const active = maxAutoSnapshots === preset.value;
              return (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() =>
                    void onSaveSettings({
                      ...settings,
                      maxAutoSnapshotsPerProfile: preset.value,
                    })
                  }
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-amber-500 text-zinc-950 font-semibold'
                      : 'bg-[#161922] text-zinc-300 border border-white/[0.07] hover:bg-white/[0.06]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => void api.openSnapshotsFolder()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1c202c] hover:bg-white/[0.08] border border-white/[0.07] text-xs text-zinc-200 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
            <span>Open Snapshots Folder</span>
          </button>

          {confirmClearAutoSnapshots ? (
            <div className="flex items-center gap-2 text-xs">
              <span className="text-rose-300">
                Delete all {snapshotStats?.autoSnapshots ?? 0} auto-snapshots?
              </span>
              <button
                type="button"
                onClick={() => setConfirmClearAutoSnapshots(false)}
                className="px-2 py-1 rounded text-zinc-400 hover:text-zinc-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={clearingAutoSnapshots}
                onClick={async () => {
                  setClearingAutoSnapshots(true);
                  try {
                    await api.pruneProfileAutoSnapshots({
                      profileId: null,
                      keepPerProfile: 0,
                    });
                    await onRefreshSnapshotStats();
                    setConfirmClearAutoSnapshots(false);
                  } finally {
                    setClearingAutoSnapshots(false);
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 font-semibold cursor-pointer disabled:opacity-50"
              >
                {clearingAutoSnapshots ? 'Clearing...' : 'Confirm Clear'}
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={!snapshotStats || snapshotStats.autoSnapshots === 0}
              onClick={() => setConfirmClearAutoSnapshots(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.04] hover:bg-rose-500/15 hover:text-rose-300 border border-white/[0.07] text-xs text-zinc-300 cursor-pointer disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear Auto-Snapshots</span>
            </button>
          )}
        </div>
      </div>

      {/* Storage & Folder Shortcuts */}
      <div className="p-6 rounded-2xl bg-[#141720] border border-white/[0.06] space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">
            Folders
          </h2>
          <p className="text-xs text-zinc-500 mt-1">
            Quick shortcuts to your Vintage Story directories.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => api.openModsFolder()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1c202c] hover:bg-white/[0.08] border border-white/[0.07] text-xs text-zinc-200 active:scale-[0.98] cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
            <span>Mods</span>
          </button>
          <button
            type="button"
            onClick={() => api.openModConfigsFolder()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1c202c] hover:bg-white/[0.08] border border-white/[0.07] text-xs text-zinc-200 active:scale-[0.98] cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
            <span>ModConfig</span>
          </button>
          <button
            type="button"
            onClick={() => api.openLogsFolder()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1c202c] hover:bg-white/[0.08] border border-white/[0.07] text-xs text-zinc-200 active:scale-[0.98] cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
            <span>Logs</span>
          </button>
          <button
            type="button"
            onClick={() => api.openDataFolder()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1c202c] hover:bg-white/[0.08] border border-white/[0.07] text-xs text-zinc-200 active:scale-[0.98] cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5 text-zinc-400" />
            <span>Data Folder</span>
          </button>
        </div>
      </div>

      {/* Remote App Updates */}
      <div className="p-6 rounded-2xl bg-[#141720] border border-white/[0.06] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100">
              VMM Updates
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Check for new Vintage Mod Manager releases.
            </p>
          </div>

          <button
            type="button"
            disabled={checkingAppUpdate}
            onClick={async () => {
              setCheckingAppUpdate(true);
              setAppUpdateErr(null);
              try {
                const info = await api.checkAppUpdate(includeBetaUpdates);
                setAppUpdateInfo(info);
              } catch (err) {
                setAppUpdateErr(err instanceof Error ? err.message : String(err));
              } finally {
                setCheckingAppUpdate(false);
              }
            }}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 text-xs font-semibold cursor-pointer"
          >
            {checkingAppUpdate ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>Check for Updates</span>
          </button>
        </div>

        <div className="flex items-center justify-between gap-4 pt-1 border-t border-white/[0.06]">
          <div className="pt-2">
            <div className="text-xs font-medium text-zinc-200">
              Opt in to Beta Releases
            </div>
            <div className="text-[11px] text-zinc-500">
              Include pre-release beta builds when checking for VMM updates.
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={includeBetaUpdates}
            onClick={() => {
              const next = !includeBetaUpdates;
              setIncludeBetaUpdates(next);
              void onSaveSettings({
                ...settings,
                includeBetaUpdates: next,
              });
            }}
            className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
              includeBetaUpdates ? 'bg-amber-500' : 'bg-zinc-700'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition ${
                includeBetaUpdates ? 'translate-x-4' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {appUpdateErr && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-300">
            {appUpdateErr}
          </div>
        )}

        {appUpdateInfo && (
          <div className="p-3.5 rounded-xl bg-[#0e1015] border border-white/[0.06] space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-zinc-200 font-medium">
                  {appUpdateInfo.updateAvailable
                    ? `Update available: v${appUpdateInfo.latestVersion} (current v${appUpdateInfo.currentVersion})`
                    : `You are up to date (v${appUpdateInfo.currentVersion})`}
                </span>
                {appUpdateInfo.isPrerelease && (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-amber-500/15 text-amber-400 border border-amber-500/30 shrink-0">
                    BETA
                  </span>
                )}
              </div>
              {appUpdateInfo.updateAvailable && (
                <button
                  type="button"
                  disabled={installingAppUpdate}
                  onClick={async () => {
                    if (!appUpdateInfo.downloadUrl) {
                      await api.openExternalUrl(appUpdateInfo.htmlUrl);
                      return;
                    }
                    setInstallingAppUpdate(true);
                    setAppUpdateErr(null);
                    try {
                      await api.installAppUpdate(
                        appUpdateInfo.latestVersion,
                        includeBetaUpdates
                      );
                    } catch (err) {
                      setAppUpdateErr(
                        err instanceof Error ? err.message : String(err)
                      );
                      setInstallingAppUpdate(false);
                    }
                  }}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 font-medium cursor-pointer disabled:opacity-50"
                >
                  {installingAppUpdate ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {installingAppUpdate
                      ? 'Installing & Restarting...'
                      : appUpdateInfo.downloadUrl
                        ? `Update & Restart (v${appUpdateInfo.latestVersion})`
                        : `Download v${appUpdateInfo.latestVersion}`}
                  </span>
                </button>
              )}
            </div>
            {appUpdateInfo.releaseNotes && (
              <div className="max-h-40 overflow-y-auto pt-1">
                <MarkdownNotes content={appUpdateInfo.releaseNotes} compact />
              </div>
            )}
          </div>
        )}
      </div>

      {devMode && (
        <div className="animate-slide-up p-6 rounded-2xl bg-[#141720] border border-amber-500/30 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-amber-300 flex items-center gap-2">
                <Bug className="w-4 h-4" />
                <span>Developer Mode</span>
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Internal tools for testing onboarding, resetting caches, and diagnostics.
              </p>
            </div>

            {onDisableDevMode && (
              <button
                type="button"
                onClick={onDisableDevMode}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.07] text-[11px] font-medium text-zinc-300 cursor-pointer"
              >
                <Lock className="w-3 h-3" />
                <span>Lock Developer Mode</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenOnboarding}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.07] text-xs font-medium text-zinc-200 cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5 text-amber-400" />
              <span>Preview Onboarding Wizard</span>
            </button>

            {onResetOnboarding && (
              <button
                type="button"
                onClick={() => void onResetOnboarding()}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-medium text-amber-300 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Onboarding State</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleClearCache}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-rose-500/15 hover:text-rose-300 border border-white/[0.07] text-xs font-medium text-zinc-300 transition-colors cursor-pointer"
            >
              {cacheCleared ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-400">Cache Cleared</span>
                </>
              ) : (
                <>
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear Mod DB Cache</span>
                </>
              )}
            </button>

            {onRefreshMods && (
              <button
                type="button"
                disabled={rescanningMods}
                onClick={async () => {
                  setRescanningMods(true);
                  try {
                    await onRefreshMods();
                  } finally {
                    setRescanningMods(false);
                  }
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.07] text-xs font-medium text-zinc-200 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-zinc-400 ${
                    rescanningMods ? 'animate-spin' : ''
                  }`}
                />
                <span>Force Rescan Mods</span>
              </button>
            )}

            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(
                    JSON.stringify(
                      {
                        settings,
                        userAgent: navigator.userAgent,
                        timestamp: new Date().toISOString(),
                      },
                      null,
                      2
                    )
                  );
                  setCopiedDiag(true);
                  setTimeout(() => setCopiedDiag(false), 2000);
                } catch {
                  // ignore clipboard errors
                }
              }}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.07] text-xs font-medium text-zinc-200 cursor-pointer"
            >
              {copiedDiag ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-400">Copied Diagnostics</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-zinc-400" />
                  <span>Copy Diagnostics JSON</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
