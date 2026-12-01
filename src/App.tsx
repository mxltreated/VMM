import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Download, FileText, Loader2, X } from 'lucide-react';
import { api } from './api/tauri';
import { AppUpdateChangelogModal } from './components/AppUpdateChangelogModal';
import { BrowseModsView } from './components/BrowseModsView';
import { ConfigsView } from './components/ConfigsView';
import { HeaderBar } from './components/HeaderBar';
import { InstalledModsView } from './components/InstalledModsView';
import { InstallWithDepsModal } from './components/InstallWithDepsModal';
import { LogsView } from './components/LogsView';
import { ModDetailDrawer } from './components/ModDetailDrawer';
import type { ModUpdateConfirmOptions } from './components/ModUpdateChangelogModal';
import { MultiplayerView } from './components/MultiplayerView';
import { OnboardingModal } from './components/OnboardingModal';
import { ProfilesView } from './components/ProfilesView';
import { ProfileSnapshotsDrawer } from './components/ProfileSnapshotsDrawer';
import { SettingsView } from './components/SettingsView';
import { Sidebar } from './components/Sidebar';
import { SnapshotRestoreModal } from './components/SnapshotRestoreModal';
import { applyTheme, getStoredThemeId } from './utils/themes';
import type {
  AppSettings,
  AppUpdateInfo,
  BatchDownloadItem,
  DownloadProgressEvent,
  EnableModItem,
  GameStatus,
  LocalMod,
  ModConfigFile,
  ModDbDetail,
  ModDbRelease,
  ModDbSummary,
  ModInstallPlan,
  ModProfile,
  ModpackImportResult,
  NavTab,
  ProfileSettings,
  SnapshotStorageStats,
  SnapshotSummary,
} from './types';

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('installed');
  const [settings, setSettings] = useState<AppSettings>({
    gameExePath: null,
    dataPath: null,
    activeProfileId: 'default',
    preferredGameVersion: null,
    onboardingCompleted: true,
    launchArgs: null,
    autoCheckUpdates: false,
    includeBetaUpdates: false,
    theme: getStoredThemeId(),
    autoSnapshotsEnabled: true,
    maxAutoSnapshotsPerProfile: 10,
  });
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [showUpdateChangelog, setShowUpdateChangelog] = useState(false);
  const [devMode, setDevMode] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('vmm_dev_mode') === '1';
    } catch {
      return false;
    }
  });
  const [localMods, setLocalMods] = useState<LocalMod[]>([]);
  const [modConfigs, setModConfigs] = useState<ModConfigFile[]>([]);
  const [selectedConfigPath, setSelectedConfigPath] = useState<string | null>(null);
  const [profiles, setProfiles] = useState<ModProfile[]>([]);
  const [loadingMods, setLoadingMods] = useState(true);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [gameStatus, setGameStatus] = useState<GameStatus>({
    running: false,
    pid: null,
  });
  const [downloads, setDownloads] = useState<Record<string, DownloadProgressEvent>>({});
  const [selectedMod, setSelectedMod] = useState<ModDbSummary | null>(null);
  const [pendingInstallPlan, setPendingInstallPlan] = useState<ModInstallPlan | null>(null);
  const [resolvingModId, setResolvingModId] = useState<number | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfo | null>(null);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [snapshotStats, setSnapshotStats] = useState<SnapshotStorageStats | null>(null);
  const [activeSnapshotsDrawerOpen, setActiveSnapshotsDrawerOpen] = useState(false);
  const [pendingRestoreSnapshot, setPendingRestoreSnapshot] =
    useState<SnapshotSummary | null>(null);
  const [lastUpdateAllSnapshot, setLastUpdateAllSnapshot] =
    useState<SnapshotSummary | null>(null);

  const refreshLocalMods = useCallback(async () => {
    try {
      const mods = await api.listLocalMods();
      setLocalMods(mods);
    } catch {
      setLocalMods([]);
    } finally {
      setLoadingMods(false);
    }
  }, []);

  const refreshProfiles = useCallback(async () => {
    try {
      const list = await api.listProfiles();
      setProfiles(list);
    } catch {
      // ignore if dataPath not configured yet
    }
  }, []);

  const refreshConfigs = useCallback(async () => {
    try {
      const list = await api.listModConfigs();
      setModConfigs(list);
    } catch {
      setModConfigs([]);
    }
  }, []);

  const refreshSnapshotStats = useCallback(async () => {
    try {
      const res = await api.listProfileSnapshots();
      setSnapshotStats(res.stats);
    } catch {
      // ignore if config dir unavailable
    }
  }, []);

  useEffect(() => {
    if (settings.theme) {
      applyTheme(settings.theme);
    }
  }, [settings.theme]);

  useEffect(() => {
    (async () => {
      try {
        const s = await api.getSettings();
        setSettings(s);
        if (!s.onboardingCompleted) {
          setShowOnboarding(true);
        }
        await Promise.all([
          refreshLocalMods(),
          refreshProfiles(),
          refreshConfigs(),
          refreshSnapshotStats(),
        ]);
        if (s.autoCheckUpdates) {
          api
            .checkModUpdates()
            .then(setLocalMods)
            .catch(() => {});
        }
        api
          .checkAppUpdate(s.includeBetaUpdates ?? false)
          .then((info) => {
            if (info.updateAvailable) setAppUpdate(info);
          })
          .catch(() => {});
      } catch (err) {
        setBannerError(err instanceof Error ? err.message : String(err));
        await Promise.all([
          refreshLocalMods(),
          refreshProfiles(),
          refreshConfigs(),
          refreshSnapshotStats(),
        ]);
      }
      const status = await api.getGameStatus().catch(() => ({ running: false, pid: null }));
      setGameStatus(status);
    })();
  }, [refreshLocalMods, refreshProfiles, refreshConfigs, refreshSnapshotStats]);

  useEffect(() => {
    const interval = setInterval(() => {
      api
        .getGameStatus()
        .then((next) =>
          setGameStatus((prev) =>
            prev.running === next.running && prev.pid === next.pid ? prev : next
          )
        )
        .catch(() => {});
    }, 3000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    api.onDownloadProgress((ev) => {
      setDownloads((prev) => ({ ...prev, [ev.modid]: ev }));
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const enabledCount = useMemo(
    () => localMods.filter((m) => m.enabled).length,
    [localMods]
  );

  const activeProfile = useMemo(
    () =>
      profiles.find((p) => p.id === settings.activeProfileId) ??
      profiles[0] ??
      null,
    [profiles, settings.activeProfileId]
  );

  const handleSnapshotRestoreCompleted = useCallback(async () => {
    const nextSettings = await api.getSettings();
    setSettings(nextSettings);
    setLastUpdateAllSnapshot(null);
    await Promise.all([
      refreshLocalMods(),
      refreshProfiles(),
      refreshConfigs(),
      refreshSnapshotStats(),
    ]);
  }, [refreshLocalMods, refreshProfiles, refreshConfigs, refreshSnapshotStats]);

  const handleSnapshotCloneCompleted = useCallback(
    async (res: { restoreResult: unknown }) => {
      if (res.restoreResult) {
        const nextSettings = await api.getSettings();
        setSettings(nextSettings);
        await Promise.all([refreshLocalMods(), refreshConfigs()]);
      }
      await Promise.all([refreshProfiles(), refreshSnapshotStats()]);
    },
    [refreshLocalMods, refreshProfiles, refreshConfigs, refreshSnapshotStats]
  );

  const handleToggleMod = async (mod: LocalMod) => {
    try {
      await api.toggleLocalMod(mod.filename, mod.modid, !mod.enabled);
      await Promise.all([refreshLocalMods(), refreshProfiles()]);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteMod = async (mod: LocalMod) => {
    try {
      await api.deleteLocalMod(mod.filename, mod.modid, mod.enabled);
      await Promise.all([refreshLocalMods(), refreshProfiles()]);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdates(true);
    setBannerError(null);
    try {
      const updated = await api.checkModUpdates();
      setLocalMods(updated);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleSetProfileModPin = async (
    profileId: string,
    modid: string,
    version: string | null
  ) => {
    try {
      const list = await api.setProfileModPin(profileId, modid, version);
      setProfiles(list);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleClearProfileModPins = async (profileId: string) => {
    try {
      const list = await api.clearProfileModPins(profileId);
      setProfiles(list);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUpdateMod = async (
    mod: LocalMod,
    options?: ModUpdateConfirmOptions
  ): Promise<boolean> => {
    if (!mod.latestDownloadUrl || !mod.latestFilename) return false;
    try {
      await api.downloadMod({
        modid: mod.modid,
        url: mod.latestDownloadUrl,
        filename: mod.latestFilename,
        replaceOldFilename: mod.filename,
      });
      const targetProfileId =
        activeProfile?.id ?? settings.activeProfileId ?? 'default';
      if (options?.pinAction === 'repin' && mod.latestVersion && targetProfileId !== 'vanilla') {
        const list = await api.setProfileModPin(
          targetProfileId,
          mod.modid,
          mod.latestVersion
        );
        setProfiles(list);
        await refreshLocalMods();
      } else if (options?.pinAction === 'unpin' && targetProfileId !== 'vanilla') {
        const list = await api.setProfileModPin(targetProfileId, mod.modid, null);
        setProfiles(list);
        await refreshLocalMods();
      } else {
        await Promise.all([refreshLocalMods(), refreshProfiles()]);
      }
      return true;
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
      return false;
    }
  };

  const handleUpdateAllMods = async (
    modsToUpdate: LocalMod[],
    createSnapshot: boolean
  ): Promise<{ succeededModids: string[]; failedCount: number }> => {
    const items: BatchDownloadItem[] = modsToUpdate
      .filter((m) => m.latestDownloadUrl && m.latestFilename)
      .map((m) => ({
        modid: m.modid,
        url: m.latestDownloadUrl as string,
        filename: m.latestFilename as string,
        replaceOldFilename: m.filename,
      }));
    if (items.length === 0) {
      return { succeededModids: [], failedCount: 0 };
    }
    setBannerError(null);
    let safetySnapshot: SnapshotSummary | null = null;
    if (createSnapshot) {
      try {
        safetySnapshot = await api.createProfileSnapshot({
          profileId: settings.activeProfileId ?? 'default',
          label: `Before Update All (${items.length} mod${items.length === 1 ? '' : 's'})`,
          trigger: 'auto_update_all',
        });
      } catch (err) {
        setBannerError(
          `Failed to create pre-update safety snapshot: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
        return { succeededModids: [], failedCount: items.length };
      }
    }
    try {
      const result = await api.downloadModsBatch({ items, enableMods: [] });
      const updatedSettings = await api.getSettings();
      setSettings(updatedSettings);
      await Promise.all([refreshLocalMods(), refreshProfiles(), refreshSnapshotStats()]);
      if (safetySnapshot && result.succeeded.length > 0) {
        setLastUpdateAllSnapshot(safetySnapshot);
      }
      if (result.failed.length > 0) {
        const msg = result.failed
          .map((f) => `${f.filename || f.modid}: ${f.error}`)
          .join('; ');
        setBannerError(`Some mod updates failed: ${msg}`);
      }
      return {
        succeededModids: result.succeeded,
        failedCount: result.failed.length,
      };
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
      return { succeededModids: [], failedCount: items.length };
    }
  };

  const handleInstallRelease = async (detail: ModDbDetail, release: ModDbRelease) => {
    if (!release.mainfile || !release.filename) return;
    const modid = release.modidstr || String(detail.modid);
    setResolvingModId(detail.modid);
    setBannerError(null);
    try {
      const plan = await api.resolveModInstallPlan({
        modid,
        modName: detail.name,
        release,
      });
      const hasActionableDeps = plan.dependencies.some(
        (d) =>
          d.status === 'download' ||
          d.status === 'disabled' ||
          d.status === 'missing'
      );
      if (hasActionableDeps) {
        setPendingInstallPlan(plan);
        return;
      }

      await api.downloadMod({
        modid: plan.primaryModid,
        url: plan.primaryUrl,
        filename: plan.primaryFilename,
        replaceOldFilename: plan.primaryReplaceOldFilename,
      });
      const updatedSettings = await api.getSettings();
      setSettings(updatedSettings);
      await Promise.all([refreshLocalMods(), refreshProfiles()]);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      setResolvingModId(null);
    }
  };

  const handleConfirmBatchInstall = async (
    items: BatchDownloadItem[],
    enableMods: EnableModItem[]
  ) => {
    setBannerError(null);
    try {
      const result = await api.downloadModsBatch({ items, enableMods });
      const updatedSettings = await api.getSettings();
      setSettings(updatedSettings);
      await Promise.all([refreshLocalMods(), refreshProfiles()]);
      if (result.failed.length > 0) {
        const msg = result.failed
          .map((f) => `${f.filename || f.modid}: ${f.error}`)
          .join('; ');
        setBannerError(`Some downloads failed: ${msg}`);
      }
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleQuickInstall = async (summary: ModDbSummary) => {
    setResolvingModId(summary.modid);
    setBannerError(null);
    try {
      const detail = await api.getModDbDetail(String(summary.modid));
      const latest = detail.releases[0];
      if (!latest || !latest.mainfile || !latest.filename) {
        setBannerError(`No downloadable release found for ${summary.name}`);
        return;
      }
      await handleInstallRelease(detail, latest);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    } finally {
      setResolvingModId(null);
    }
  };

  const handleSwitchProfile = async (profileId: string) => {
    try {
      await api.switchProfile(profileId);
      const nextSettings = await api.getSettings();
      setSettings(nextSettings);
      await Promise.all([refreshLocalMods(), refreshProfiles()]);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateProfile = async (name: string, cloneCurrent: boolean) => {
    try {
      await api.createProfile(name, cloneCurrent);
      await refreshProfiles();
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRenameProfile = async (profileId: string, newName: string) => {
    try {
      const list = await api.renameProfile(profileId, newName);
      setProfiles(list);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteProfile = async (profileId: string) => {
    try {
      const list = await api.deleteProfile(profileId);
      setProfiles(list);
      const nextSettings = await api.getSettings();
      setSettings(nextSettings);
      await Promise.all([refreshLocalMods(), refreshSnapshotStats()]);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleUpdateProfileSettings = async (
    profileId: string,
    profileSettings: ProfileSettings
  ) => {
    const list = await api.updateProfileSettings(profileId, profileSettings);
    setProfiles(list);
  };

  const handleSnapshotProfileVersions = async (profileId: string) => {
    const list = await api.snapshotProfileVersions(profileId);
    setProfiles(list);
  };

  const handleSaveSettings = async (next: AppSettings) => {
    const saved = await api.saveSettings(next);
    setSettings(saved);
    await Promise.all([refreshLocalMods(), refreshProfiles(), refreshConfigs()]);
  };

  const handleSaveConfig = async (relPath: string, content: string) => {
    const updated = await api.saveModConfig(relPath, content);
    setModConfigs((prev) =>
      prev.map((c) => (c.relPath === updated.relPath ? updated : c))
    );
  };

  const handleConfigureMod = (relPath: string) => {
    setSelectedConfigPath(relPath);
    setActiveTab('configs');
  };

  const handleCompleteOnboarding = async (
    nextSettings: AppSettings,
    selectedProfileId: string
  ) => {
    const saved = await api.saveSettings(nextSettings);
    setSettings(saved);
    if (selectedProfileId && selectedProfileId !== saved.activeProfileId) {
      await api.switchProfile(selectedProfileId);
      const refreshed = await api.getSettings();
      setSettings(refreshed);
    }
    setShowOnboarding(false);
    await Promise.all([refreshLocalMods(), refreshProfiles(), refreshConfigs()]);
  };

  const handleSkipOnboarding = async () => {
    const saved = await api.saveSettings({
      ...settings,
      onboardingCompleted: true,
    });
    setSettings(saved);
    setShowOnboarding(false);
  };

  const handleLaunchGame = async () => {
    setLaunching(true);
    setBannerError(null);
    try {
      const status = await api.launchGame();
      setGameStatus(status);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setBannerError(msg);
      if (msg.toLowerCase().includes('not configured') || msg.toLowerCase().includes('not found')) {
        setActiveTab('settings');
      }
    } finally {
      setLaunching(false);
    }
  };

  const openInstalledModDetail = (mod: LocalMod) => {
    setSelectedMod({
      modid: 0,
      assetid: null,
      downloads: null,
      follows: null,
      trendingpoints: null,
      comments: null,
      name: mod.name,
      summary: mod.description || null,
      modidstrs: mod.modid ? [mod.modid] : [],
      author: mod.authors.join(', ') || null,
      urlalias: null,
      side: mod.side || null,
      modType: null,
      logo: null,
      tags: [],
      lastreleased: null,
    });
  };

  return (
    <div className="h-screen w-screen flex bg-[#0e1015] text-zinc-100 overflow-hidden">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        enabledCount={enabledCount}
        totalCount={localMods.length}
        gameStatus={gameStatus}
        devMode={devMode}
        onUnlockDevMode={() => {
          setDevMode(true);
          try {
            window.localStorage.setItem('vmm_dev_mode', '1');
          } catch {
            // ignore storage errors
          }
        }}
      />

      <div className="flex-1 flex flex-col min-w-0">
        <HeaderBar
          activeTab={activeTab}
          profiles={profiles}
          activeProfileId={settings.activeProfileId}
          onSwitchProfile={handleSwitchProfile}
          onLaunchGame={handleLaunchGame}
          launching={launching}
          gameStatus={gameStatus}
        />

        {appUpdate && appUpdate.updateAvailable && (
          <div className="animate-slide-up mx-6 mt-3 px-4 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-between gap-3 text-xs text-emerald-300">
            <div className="flex items-center gap-2 min-w-0">
              <Download className="w-4 h-4 shrink-0" />
              <span className="truncate">
                VMM v{appUpdate.latestVersion} is available (you are on v{appUpdate.currentVersion}).
              </span>
              {appUpdate.isPrerelease && (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-amber-500/15 text-amber-400 border border-amber-500/30 shrink-0">
                  BETA
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowUpdateChangelog(true)}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-200 font-medium cursor-pointer"
              >
                <FileText className="w-3 h-3" />
                <span>Changelog</span>
              </button>
              <button
                disabled={installingUpdate}
                onClick={async () => {
                  if (!appUpdate.downloadUrl) {
                    await api.openExternalUrl(appUpdate.htmlUrl);
                    return;
                  }
                  setInstallingUpdate(true);
                  try {
                    await api.installAppUpdate(
                      appUpdate.latestVersion,
                      settings.includeBetaUpdates ?? false
                    );
                  } catch (err) {
                    setBannerError(err instanceof Error ? err.message : String(err));
                    setInstallingUpdate(false);
                  }
                }}
                className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold cursor-pointer disabled:opacity-50"
              >
                {installingUpdate && <Loader2 className="w-3 h-3 animate-spin" />}
                <span>{installingUpdate ? 'Installing & Restarting...' : 'Update & Restart'}</span>
              </button>
              <button
                onClick={() => setAppUpdate(null)}
                className="p-1 hover:bg-emerald-500/20 rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {bannerError && (
          <div className="animate-slide-up mx-6 mt-3 px-4 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-between gap-3 text-xs text-rose-300">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">{bannerError}</span>
            </div>
            <button
              onClick={() => setBannerError(null)}
              className="p-1 hover:bg-rose-500/20 rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <main key={activeTab} className="animate-fade-in flex-1 min-h-0 flex flex-col">
          {activeTab === 'installed' && (
            <InstalledModsView
              mods={localMods}
              configs={modConfigs}
              loading={loadingMods}
              checkingUpdates={checkingUpdates}
              downloads={downloads}
              activeProfileId={activeProfile?.id ?? settings.activeProfileId}
              activeProfileName={activeProfile?.name ?? 'Default'}
              activeProfileSnapshotCount={
                snapshotStats?.perProfileCounts[activeProfile?.id ?? 'default'] ?? 0
              }
              autoSnapshotsEnabled={settings.autoSnapshotsEnabled ?? true}
              pinnedModVersions={activeProfile?.settings.pinnedModVersions ?? {}}
              lastUpdateAllSnapshot={lastUpdateAllSnapshot}
              onDismissLastUpdateAllSnapshot={() => setLastUpdateAllSnapshot(null)}
              onOpenActiveSnapshots={() => setActiveSnapshotsDrawerOpen(true)}
              onRollbackSnapshot={(snap) => setPendingRestoreSnapshot(snap)}
              onSetModPin={(modid, version) =>
                handleSetProfileModPin(
                  activeProfile?.id ?? settings.activeProfileId ?? 'default',
                  modid,
                  version
                )
              }
              onToggleMod={handleToggleMod}
              onDeleteMod={handleDeleteMod}
              onUpdateMod={handleUpdateMod}
              onUpdateAllMods={handleUpdateAllMods}
              onConfigureMod={handleConfigureMod}
              onSelectMod={openInstalledModDetail}
              onCheckUpdates={handleCheckUpdates}
              onOpenFolder={() => api.openModsFolder().catch((e) => setBannerError(String(e)))}
            />
          )}

          {activeTab === 'browse' && (
            <BrowseModsView
              installedMods={localMods}
              downloads={downloads}
              resolvingModId={resolvingModId}
              onSelectMod={setSelectedMod}
              onQuickInstall={handleQuickInstall}
            />
          )}

          {activeTab === 'configs' && (
            <ConfigsView
              configs={modConfigs}
              selectedRelPath={selectedConfigPath}
              onSelectConfig={setSelectedConfigPath}
              onSaveConfig={handleSaveConfig}
              onRefresh={refreshConfigs}
              onOpenFolder={() =>
                api.openModConfigsFolder().catch((e) => setBannerError(String(e)))
              }
            />
          )}

          {activeTab === 'profiles' && (
            <ProfilesView
              profiles={profiles}
              localMods={localMods}
              activeProfileId={settings.activeProfileId}
              snapshotCounts={snapshotStats?.perProfileCounts ?? {}}
              gameStatus={gameStatus}
              onSwitchProfile={handleSwitchProfile}
              onCreateProfile={handleCreateProfile}
              onRenameProfile={handleRenameProfile}
              onDeleteProfile={handleDeleteProfile}
              onUpdateProfileSettings={handleUpdateProfileSettings}
              onSnapshotProfileVersions={handleSnapshotProfileVersions}
              onSetProfileModPin={handleSetProfileModPin}
              onClearProfileModPins={handleClearProfileModPins}
              onModpackImported={async (res: ModpackImportResult) => {
                setSettings((s) => ({ ...s, activeProfileId: res.profile.id }));
                await Promise.all([
                  refreshLocalMods(),
                  refreshProfiles(),
                  refreshConfigs(),
                  refreshSnapshotStats(),
                ]);
              }}
              onSnapshotsChanged={refreshSnapshotStats}
              onRestoreCompleted={handleSnapshotRestoreCompleted}
              onCloneCompleted={handleSnapshotCloneCompleted}
              onError={(msg) => setBannerError(msg)}
            />
          )}

          {activeTab === 'multiplayer' && (
            <MultiplayerView
              activeProfile={
                profiles.find((p) => p.id === settings.activeProfileId) ?? null
              }
              profiles={profiles}
              localMods={localMods}
              gameStatus={gameStatus}
              onProfileStateChanged={handleSnapshotRestoreCompleted}
              onError={(msg) => setBannerError(msg)}
            />
          )}

          {activeTab === 'logs' && (
            <LogsView
              installedMods={localMods}
              onToggleMod={handleToggleMod}
              onSelectInstalledMod={openInstalledModDetail}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              settings={settings}
              snapshotStats={snapshotStats}
              onSaveSettings={handleSaveSettings}
              onRefreshSnapshotStats={refreshSnapshotStats}
              onOpenOnboarding={() => setShowOnboarding(true)}
              onResetOnboarding={async () => {
                await handleSaveSettings({
                  ...settings,
                  onboardingCompleted: false,
                });
                setShowOnboarding(true);
              }}
              onRefreshMods={refreshLocalMods}
              devMode={devMode}
              onDisableDevMode={() => {
                setDevMode(false);
                try {
                  window.localStorage.removeItem('vmm_dev_mode');
                } catch {
                  // ignore storage errors
                }
              }}
            />
          )}
        </main>

        <footer className="h-7 shrink-0 border-t border-white/[0.04] bg-[#0e1015]/90 px-6 flex items-center justify-between text-[11px] text-zinc-600 select-none">
          <span>Vintage Mod Manager (VMM) • v1.3.0-beta.2</span>
          <span>Modpack Sharing &amp; Encrypted P2P Multiplayer</span>
        </footer>
      </div>

      <ModDetailDrawer
        modSummary={selectedMod}
        installedMods={localMods}
        downloads={downloads}
        resolvingInstall={
          Boolean(selectedMod && resolvingModId === selectedMod.modid)
        }
        onClose={() => setSelectedMod(null)}
        onInstallRelease={handleInstallRelease}
      />

      {pendingInstallPlan && (
        <InstallWithDepsModal
          plan={pendingInstallPlan}
          downloads={downloads}
          onClose={() => setPendingInstallPlan(null)}
          onConfirmInstall={handleConfirmBatchInstall}
        />
      )}

      {showUpdateChangelog && appUpdate && (
        <AppUpdateChangelogModal
          updateInfo={appUpdate}
          installing={installingUpdate}
          onClose={() => setShowUpdateChangelog(false)}
          onInstall={async () => {
            if (!appUpdate.downloadUrl) {
              await api.openExternalUrl(appUpdate.htmlUrl);
              return;
            }
            setInstallingUpdate(true);
            try {
              await api.installAppUpdate(
                appUpdate.latestVersion,
                settings.includeBetaUpdates ?? false
              );
            } catch (err) {
              setBannerError(err instanceof Error ? err.message : String(err));
              setInstallingUpdate(false);
            }
          }}
        />
      )}

      {showOnboarding && (
        <OnboardingModal
          settings={settings}
          onComplete={handleCompleteOnboarding}
          onSkip={handleSkipOnboarding}
        />
      )}

      {activeSnapshotsDrawerOpen && (
        <ProfileSnapshotsDrawer
          profile={activeProfile}
          gameStatus={gameStatus}
          onClose={() => setActiveSnapshotsDrawerOpen(false)}
          onSnapshotsChanged={refreshSnapshotStats}
          onRestoreCompleted={handleSnapshotRestoreCompleted}
          onCloneCompleted={handleSnapshotCloneCompleted}
          onError={(msg) => setBannerError(msg)}
        />
      )}

      {pendingRestoreSnapshot && (
        <SnapshotRestoreModal
          snapshot={pendingRestoreSnapshot}
          gameStatus={gameStatus}
          onClose={() => setPendingRestoreSnapshot(null)}
          onRestored={handleSnapshotRestoreCompleted}
          onError={(msg) => setBannerError(msg)}
        />
      )}
    </div>
  );
}

export default App;
