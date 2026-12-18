import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  FolderOpen,
  History,
  Loader2,
  Package,
  Pin,
  PinOff,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { DependencyTooltipBadge } from './DependencyTooltip';
import {
  ModUpdateChangelogModal,
  type ModUpdateConfirmOptions,
} from './ModUpdateChangelogModal';
import {
  evaluateDependenciesAgainstLocal,
  splitDependenciesMap,
} from '../utils/dependencies';
import { scoreSearchFields } from '../utils/search';
import type {
  DownloadProgressEvent,
  LocalMod,
  ModConfigFile,
  SnapshotSummary,
} from '../types';

interface InstalledModsViewProps {
  mods: LocalMod[];
  configs: ModConfigFile[];
  loading: boolean;
  checkingUpdates: boolean;
  downloads: Record<string, DownloadProgressEvent>;
  activeProfileId: string | null;
  activeProfileName: string;
  activeProfileSnapshotCount: number;
  autoSnapshotsEnabled: boolean;
  pinnedModVersions: Record<string, string>;
  lastUpdateAllSnapshot: SnapshotSummary | null;
  onDismissLastUpdateAllSnapshot: () => void;
  onOpenActiveSnapshots: () => void;
  onRollbackSnapshot: (snapshot: SnapshotSummary) => void;
  onSetModPin: (modid: string, version: string | null) => Promise<void>;
  onToggleMod: (mod: LocalMod) => void;
  onDeleteMod: (mod: LocalMod) => void;
  onUpdateMod: (mod: LocalMod, options?: ModUpdateConfirmOptions) => Promise<boolean>;
  onUpdateAllMods: (
    mods: LocalMod[],
    createSnapshot: boolean
  ) => Promise<{ succeededModids: string[]; failedCount: number }>;
  onConfigureMod: (relPath: string) => void;
  onSelectMod: (mod: LocalMod) => void;
  onCheckUpdates: () => void;
  onOpenFolder: () => void;
}

type FilterMode = 'all' | 'enabled' | 'disabled' | 'updates' | 'pinned';
type SortMode = 'name' | 'updated' | 'installed';
type SortDirection = 'asc' | 'desc';

const SORT_OPTIONS: { value: SortMode; label: string }[] = [
  { value: 'name', label: 'Name' },
  { value: 'updated', label: 'Recently Updated' },
  { value: 'installed', label: 'Recently Installed' },
];

const SORT_MODE_STORAGE_KEY = 'vmm.installedMods.sortMode';
const SORT_DIR_STORAGE_KEY = 'vmm.installedMods.sortDir';

function loadInitialSortMode(): SortMode {
  try {
    const raw = window.localStorage.getItem(SORT_MODE_STORAGE_KEY);
    if (raw === 'name' || raw === 'updated' || raw === 'installed') return raw;
  } catch {
    // ignore storage access errors
  }
  return 'name';
}

function loadInitialSortDir(mode: SortMode): SortDirection {
  try {
    const raw = window.localStorage.getItem(SORT_DIR_STORAGE_KEY);
    if (raw === 'asc' || raw === 'desc') return raw;
  } catch {
    // ignore storage access errors
  }
  return mode === 'name' ? 'asc' : 'desc';
}

function formatRelativeTime(timestampMs: number): string {
  const diffSec = Math.round((Date.now() - timestampMs) / 1000);
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  const diffMonth = Math.floor(diffDay / 30);
  if (diffMonth < 12) return `${diffMonth}mo ago`;
  const diffYear = Math.floor(diffDay / 365);
  return `${diffYear}y ago`;
}

export function InstalledModsView({
  mods,
  configs,
  loading,
  checkingUpdates,
  downloads,
  activeProfileId,
  activeProfileName,
  activeProfileSnapshotCount,
  autoSnapshotsEnabled,
  pinnedModVersions,
  lastUpdateAllSnapshot,
  onDismissLastUpdateAllSnapshot,
  onOpenActiveSnapshots,
  onRollbackSnapshot,
  onSetModPin,
  onToggleMod,
  onDeleteMod,
  onUpdateMod,
  onUpdateAllMods,
  onConfigureMod,
  onSelectMod,
  onCheckUpdates,
  onOpenFolder,
}: InstalledModsViewProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<FilterMode>('all');
  const [sortMode, setSortMode] = useState<SortMode>(loadInitialSortMode);
  const [sortDir, setSortDir] = useState<SortDirection>(() =>
    loadInitialSortDir(loadInitialSortMode())
  );
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const sortMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!sortMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setSortMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSortMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [sortMenuOpen]);

  useEffect(() => {
    try {
      window.localStorage.setItem(SORT_MODE_STORAGE_KEY, sortMode);
      window.localStorage.setItem(SORT_DIR_STORAGE_KEY, sortDir);
    } catch {
      // ignore storage access errors
    }
  }, [sortMode, sortDir]);

  const handleSortModeChange = useCallback((next: SortMode) => {
    setSortMode(next);
    setSortDir(next === 'name' ? 'asc' : 'desc');
    setSortMenuOpen(false);
  }, []);
  const [pendingUpdateMod, setPendingUpdateMod] = useState<LocalMod | null>(null);
  const [updatingModIds, setUpdatingModIds] = useState<Set<string>>(() => new Set());
  const [recentlyUpdatedModIds, setRecentlyUpdatedModIds] = useState<Set<string>>(
    () => new Set()
  );
  const updatedTimersRef = useRef<Map<string, number>>(new Map());
  const [updateAllPhase, setUpdateAllPhase] = useState<'idle' | 'updating' | 'updated'>('idle');
  const [updateAllConfirmOpen, setUpdateAllConfirmOpen] = useState(false);
  const [updateAllHoverOpen, setUpdateAllHoverOpen] = useState(false);
  const [createSnapshotBeforeUpdateAll, setCreateSnapshotBeforeUpdateAll] = useState(
    autoSnapshotsEnabled
  );
  const [updateAllCoords, setUpdateAllCoords] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });
  const updateAllBtnRef = useRef<HTMLButtonElement>(null);
  const updateAllPopoverRef = useRef<HTMLDivElement>(null);
  const updateAllTimerRef = useRef<number | null>(null);

  const pinnedMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const [k, v] of Object.entries(pinnedModVersions ?? {})) {
      if (k.trim() && v.trim()) {
        map.set(k.trim().toLowerCase(), v);
      }
    }
    return map;
  }, [pinnedModVersions]);

  const updatableMods = useMemo(
    () =>
      mods.filter(
        (m) => m.updateAvailable && m.latestDownloadUrl && m.latestFilename
      ),
    [mods]
  );

  const unpinnedUpdatableMods = useMemo(
    () => updatableMods.filter((m) => !pinnedMap.has(m.modid.toLowerCase())),
    [updatableMods, pinnedMap]
  );

  const pinnedUpdatableMods = useMemo(
    () => updatableMods.filter((m) => pinnedMap.has(m.modid.toLowerCase())),
    [updatableMods, pinnedMap]
  );

  const pinnedInstalledCount = useMemo(
    () => mods.filter((m) => pinnedMap.has(m.modid.toLowerCase())).length,
    [mods, pinnedMap]
  );

  useEffect(() => {
    const timers = updatedTimersRef.current;
    return () => {
      for (const id of timers.values()) {
        window.clearTimeout(id);
      }
      timers.clear();
      if (updateAllTimerRef.current !== null) {
        window.clearTimeout(updateAllTimerRef.current);
      }
    };
  }, []);

  const positionUpdateAllOverlay = useCallback(() => {
    const el = updateAllBtnRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const width = 320;
    const clampedLeft = Math.max(
      12,
      Math.min(rect.right - width, window.innerWidth - width - 12)
    );
    setUpdateAllCoords({ top: rect.bottom + 8, left: clampedLeft });
  }, []);

  useEffect(() => {
    if (!updateAllConfirmOpen && !updateAllHoverOpen) return;
    positionUpdateAllOverlay();
    const onScrollOrResize = () => positionUpdateAllOverlay();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [updateAllConfirmOpen, updateAllHoverOpen, positionUpdateAllOverlay]);

  useEffect(() => {
    if (!updateAllConfirmOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !updateAllBtnRef.current?.contains(target) &&
        !updateAllPopoverRef.current?.contains(target)
      ) {
        setUpdateAllConfirmOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setUpdateAllConfirmOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [updateAllConfirmOpen]);

  useEffect(() => {
    if (unpinnedUpdatableMods.length === 0) {
      setUpdateAllConfirmOpen(false);
    }
  }, [unpinnedUpdatableMods.length]);

  const markModRecentlyUpdated = useCallback((key: string) => {
    setRecentlyUpdatedModIds((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
    const existing = updatedTimersRef.current.get(key);
    if (existing !== undefined) {
      window.clearTimeout(existing);
    }
    const timerId = window.setTimeout(() => {
      updatedTimersRef.current.delete(key);
      setRecentlyUpdatedModIds((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }, 2400);
    updatedTimersRef.current.set(key, timerId);
  }, []);

  const handleConfirmUpdate = async (
    mod: LocalMod,
    options?: ModUpdateConfirmOptions
  ): Promise<boolean> => {
    const key = mod.modid.toLowerCase();
    setUpdatingModIds((prev) => {
      const next = new Set(prev);
      next.add(key);
      return next;
    });
    try {
      const ok = await onUpdateMod(mod, options);
      if (ok) {
        markModRecentlyUpdated(key);
      }
      return ok;
    } finally {
      setUpdatingModIds((prev) => {
        if (!prev.has(key)) return prev;
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const handleRunUpdateAll = async () => {
    const targets = unpinnedUpdatableMods;
    if (targets.length === 0 || updateAllPhase === 'updating') return;
    setUpdateAllConfirmOpen(false);
    setUpdateAllHoverOpen(false);
    setUpdateAllPhase('updating');

    const targetKeys = targets.map((m) => m.modid.toLowerCase());
    setUpdatingModIds((prev) => {
      const next = new Set(prev);
      for (const k of targetKeys) next.add(k);
      return next;
    });

    try {
      const { succeededModids, failedCount } = await onUpdateAllMods(
        targets,
        createSnapshotBeforeUpdateAll
      );
      for (const id of succeededModids) {
        markModRecentlyUpdated(id.toLowerCase());
      }
      if (succeededModids.length > 0 && failedCount === 0) {
        setUpdateAllPhase('updated');
        if (updateAllTimerRef.current !== null) {
          window.clearTimeout(updateAllTimerRef.current);
        }
        updateAllTimerRef.current = window.setTimeout(() => {
          updateAllTimerRef.current = null;
          setUpdateAllPhase('idle');
        }, 2200);
      } else {
        setUpdateAllPhase('idle');
      }
    } finally {
      setUpdatingModIds((prev) => {
        const next = new Set(prev);
        for (const k of targetKeys) next.delete(k);
        return next;
      });
    }
  };

  const updatesCount = useMemo(
    () => mods.filter((m) => m.updateAvailable).length,
    [mods]
  );

  const localModsById = useMemo(() => {
    const map = new Map<string, LocalMod>();
    for (const m of mods) {
      if (m.modid) {
        map.set(m.modid.toLowerCase(), m);
      }
    }
    return map;
  }, [mods]);

  const filtered = useMemo(() => {
    const q = search.trim();
    const sortTier = (m: LocalMod): number => {
      const modKey = m.modid.toLowerCase();
      const isPinned = pinnedMap.has(modKey);
      const hasUpdate = m.updateAvailable || recentlyUpdatedModIds.has(modKey);
      if (isPinned && hasUpdate) return 0;
      if (isPinned) return 1;
      if (hasUpdate) return 2;
      return 3;
    };
    const compareByName = (a: LocalMod, b: LocalMod) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    const dirMultiplier = sortDir === 'asc' ? 1 : -1;
    const compareMods = (a: LocalMod, b: LocalMod) => {
      if (sortMode === 'updated' || sortMode === 'installed') {
        const aTime = (sortMode === 'updated' ? a.updatedAt : a.installedAt) ?? 0;
        const bTime = (sortMode === 'updated' ? b.updatedAt : b.installedAt) ?? 0;
        if (aTime !== bTime) {
          return (aTime - bTime) * dirMultiplier;
        }
        return compareByName(a, b);
      }
      return (sortTier(a) - sortTier(b)) || compareByName(a, b) * dirMultiplier;
    };

    const base = mods.filter((m) => {
      const modKey = m.modid.toLowerCase();
      if (filter === 'enabled' && !m.enabled) return false;
      if (filter === 'disabled' && m.enabled) return false;
      if (
        filter === 'updates' &&
        !m.updateAvailable &&
        !recentlyUpdatedModIds.has(modKey)
      ) {
        return false;
      }
      if (filter === 'pinned' && !pinnedMap.has(modKey)) {
        return false;
      }
      return true;
    });
    if (!q) {
      return [...base].sort(compareMods);
    }

    return base
      .map((m) => ({
        mod: m,
        score: scoreSearchFields(q, [
          { text: m.name, weight: 3 },
          { text: m.modid, weight: 2 },
          { text: m.authors.join(' '), weight: 1 },
          { text: m.description ?? '', weight: 0.5, allowFuzzy: false },
        ]),
      }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || compareMods(a.mod, b.mod))
      .map((entry) => entry.mod);
  }, [mods, search, filter, sortMode, sortDir, recentlyUpdatedModIds, pinnedMap]);

  return (
    <div className="flex flex-col h-full">
      <div className="px-6 py-4 border-b border-white/[0.05] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
          <div className="relative flex-1 min-w-[160px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter installed mods..."
              className="w-full bg-[#161922] border border-white/[0.07] rounded-lg pl-8 pr-3 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500/40"
            />
          </div>

          <div className="flex items-center bg-[#161922] border border-white/[0.07] rounded-lg p-0.5 text-xs">
            {(
              [
                ['all', 'All'],
                ['enabled', 'Enabled'],
                ['disabled', 'Disabled'],
                ['updates', `Updates${updatesCount ? ` (${updatesCount})` : ''}`],
                ['pinned', `Pinned${pinnedInstalledCount ? ` (${pinnedInstalledCount})` : ''}`],
              ] as [FilterMode, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setFilter(key)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  filter === key
                    ? 'bg-white/[0.08] text-zinc-100'
                    : 'text-zinc-500 hover:text-zinc-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div
            ref={sortMenuRef}
            className="relative flex items-center gap-1 shrink-0 bg-[#161922] border border-white/[0.07] rounded-lg px-2 py-1 text-xs"
          >
            <button
              type="button"
              aria-label="Sort installed mods"
              aria-haspopup="listbox"
              aria-expanded={sortMenuOpen}
              onClick={() => setSortMenuOpen((open) => !open)}
              className="flex items-center gap-1.5 text-zinc-300 hover:text-zinc-100 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <span>{SORT_OPTIONS.find((o) => o.value === sortMode)?.label ?? 'Name'}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-zinc-400 transition-transform duration-200 ${
                  sortMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            <div
              role="listbox"
              aria-label="Sort options"
              className={`absolute right-0 top-full mt-1.5 w-44 rounded-lg border border-white/[0.09] bg-[#161922]/95 backdrop-blur-md shadow-xl shadow-black/40 p-1 z-30 origin-top-right transition-all duration-150 ease-out ${
                sortMenuOpen
                  ? 'opacity-100 scale-100 translate-y-0 pointer-events-auto'
                  : 'opacity-0 scale-95 -translate-y-1 pointer-events-none'
              }`}
            >
              {SORT_OPTIONS.map((opt) => {
                const active = opt.value === sortMode;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => handleSortModeChange(opt.value)}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-500/15 text-amber-300'
                        : 'text-zinc-300 hover:bg-white/[0.06] hover:text-zinc-100'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {active && <Check className="w-3.5 h-3.5 text-amber-400" />}
                  </button>
                );
              })}
            </div>

            <div className="w-px h-3.5 bg-white/[0.08] mx-0.5" />
            <button
              type="button"
              onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
              title={
                sortMode === 'name'
                  ? sortDir === 'asc'
                    ? 'Ascending (A–Z)'
                    : 'Descending (Z–A)'
                  : sortDir === 'desc'
                    ? 'Newest first'
                    : 'Oldest first'
              }
              aria-label="Toggle sort direction"
              className="p-0.5 rounded text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.08] transition-all duration-150 cursor-pointer active:scale-90"
            >
              {sortDir === 'asc' ? (
                <ArrowUp className="w-3.5 h-3.5" />
              ) : (
                <ArrowDown className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {(unpinnedUpdatableMods.length > 0 || updateAllPhase !== 'idle') ? (
            <button
              ref={updateAllBtnRef}
              type="button"
              onClick={() => {
                if (updateAllPhase !== 'idle') return;
                positionUpdateAllOverlay();
                setUpdateAllHoverOpen(false);
                if (!updateAllConfirmOpen) {
                  setCreateSnapshotBeforeUpdateAll(autoSnapshotsEnabled);
                }
                setUpdateAllConfirmOpen((prev) => !prev);
              }}
              onMouseEnter={() => {
                if (updateAllConfirmOpen || updateAllPhase !== 'idle') return;
                positionUpdateAllOverlay();
                setUpdateAllHoverOpen(true);
              }}
              onMouseLeave={() => setUpdateAllHoverOpen(false)}
              onFocus={() => {
                if (updateAllConfirmOpen || updateAllPhase !== 'idle') return;
                positionUpdateAllOverlay();
                setUpdateAllHoverOpen(true);
              }}
              onBlur={() => setUpdateAllHoverOpen(false)}
              disabled={updateAllPhase !== 'idle'}
              aria-expanded={updateAllConfirmOpen}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-all duration-300 ${
                updateAllPhase === 'updated'
                  ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300 animate-updated-glow cursor-default'
                  : updateAllPhase === 'updating'
                    ? 'bg-amber-500/15 border-amber-500/30 text-amber-300 opacity-80 cursor-wait'
                    : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/30 text-amber-300 cursor-pointer'
              }`}
            >
              {updateAllPhase === 'updated' ? (
                <CheckCircle2 className="w-3.5 h-3.5 animate-check-pop" />
              ) : updateAllPhase === 'updating' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ArrowUpCircle className="w-3.5 h-3.5" />
              )}
              <span>
                {updateAllPhase === 'updated'
                  ? 'All Updated'
                  : updateAllPhase === 'updating'
                    ? 'Updating...'
                    : `Update All (${unpinnedUpdatableMods.length})`}
              </span>
            </button>
          ) : (
            pinnedUpdatableMods.length > 0 && (
              <span
                title={`All ${pinnedUpdatableMods.length} available update(s) are locked by version pins in ${activeProfileName}`}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-white/[0.07] text-xs font-medium text-zinc-400 select-none"
              >
                <Pin className="w-3.5 h-3.5 text-amber-400" />
                <span>
                  {pinnedUpdatableMods.length} update
                  {pinnedUpdatableMods.length === 1 ? '' : 's'} pinned
                </span>
              </span>
            )
          )}

          <button
            onClick={onCheckUpdates}
            disabled={checkingUpdates || mods.length === 0 || updateAllPhase === 'updating'}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161922] hover:bg-white/[0.06] border border-white/[0.07] text-xs font-medium text-zinc-300 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${checkingUpdates ? 'animate-spin text-amber-400' : ''}`}
            />
            <span>{checkingUpdates ? 'Checking...' : 'Check Updates'}</span>
          </button>

          <button
            type="button"
            onClick={onOpenActiveSnapshots}
            title={`Manage snapshots for ${activeProfileName}`}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161922] hover:bg-white/[0.06] border border-white/[0.07] text-xs font-medium text-zinc-300 transition-colors cursor-pointer"
          >
            <History className="w-3.5 h-3.5 text-amber-400" />
            <span>Snapshots</span>
            {activeProfileSnapshotCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-white/[0.08] text-[10px] text-zinc-200 tabular-nums">
                {activeProfileSnapshotCount}
              </span>
            )}
          </button>

          <button
            onClick={onOpenFolder}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#161922] hover:bg-white/[0.06] border border-white/[0.07] text-xs font-medium text-zinc-300 transition-colors cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            <span>Mods Folder</span>
          </button>
        </div>
      </div>

      {lastUpdateAllSnapshot && (
        <div className="animate-slide-up mx-6 mt-4 px-4 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-300">
          <div className="flex items-center gap-2 min-w-0">
            <ShieldCheck className="w-4 h-4 shrink-0" />
            <span className="truncate">
              Safety snapshot <span className="font-semibold">&ldquo;{lastUpdateAllSnapshot.label}&rdquo;</span> saved before Update All.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onRollbackSnapshot(lastUpdateAllSnapshot)}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 font-semibold cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Rollback</span>
            </button>
            <button
              type="button"
              onClick={onOpenActiveSnapshots}
              className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-zinc-200 font-medium cursor-pointer"
            >
              View Snapshots
            </button>
            <button
              type="button"
              onClick={onDismissLastUpdateAllSnapshot}
              title="Dismiss"
              className="p-1 hover:bg-emerald-500/20 rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-6">
        {loading ? (
          <div className="flex items-center justify-center h-48 text-xs text-zinc-500">
            Scanning Mods directory...
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-56 text-center border border-dashed border-white/[0.07] rounded-2xl bg-white/[0.01]">
            <Package className="w-8 h-8 text-zinc-600 mb-2" />
            <p className="text-sm font-medium text-zinc-300">
              {mods.length === 0 ? 'No mods installed yet' : 'No matching mods'}
            </p>
            <p className="text-xs text-zinc-500 mt-1">
              {mods.length === 0
                ? 'Head over to Mod DB to download your first mod.'
                : 'Try adjusting your search or filter.'}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((mod, idx) => {
              const dl = downloads[mod.modid];
              const modKey = mod.modid.toLowerCase();
              const pinnedVer = pinnedMap.get(modKey) ?? null;
              const isPinned = pinnedVer !== null;
              const isDrifted = isPinned && pinnedVer !== mod.version;
              const isVanillaProfile = activeProfileId === 'vanilla';
              const isUpdating = updatingModIds.has(modKey) || Boolean(dl && !dl.done);
              const isRecentlyUpdated = recentlyUpdatedModIds.has(modKey);
              const cleanModId = modKey.replace(/[^a-z0-9]/g, '');
              const matchedConfig = configs.find((c) => {
                const base = c.filename.toLowerCase().replace(/[^a-z0-9]/g, '');
                return cleanModId.length >= 3 && base.includes(cleanModId);
              });
              const { modDependencies, gameRequirements } = splitDependenciesMap(
                mod.dependencies
              );
              const evaluatedDeps = evaluateDependenciesAgainstLocal(
                modDependencies,
                gameRequirements,
                localModsById
              );
              return (
                <div
                  key={`${mod.enabled ? 'e' : 'd'}-${mod.filename}`}
                  onClick={() => onSelectMod(mod)}
                  style={{ animationDelay: `${Math.min(idx * 20, 220)}ms` }}
                  className={`animate-slide-up group flex items-center justify-between gap-4 p-3.5 rounded-xl border transition-all duration-150 cursor-pointer ${
                    isRecentlyUpdated
                      ? 'bg-[#141720] border-emerald-500/35 hover:bg-[#171b26]'
                      : mod.enabled
                        ? 'bg-[#141720] border-white/[0.06] hover:border-white/[0.14] hover:bg-[#171b26]'
                        : 'bg-[#11131a]/60 border-white/[0.04] opacity-70 hover:opacity-100'
                  }`}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    {mod.iconBase64 ? (
                      <img
                        src={mod.iconBase64}
                        alt={mod.name}
                        className="w-10 h-10 rounded-lg object-cover bg-zinc-900 shrink-0 border border-white/[0.06]"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-lg bg-white/[0.04] border border-white/[0.06] flex items-center justify-center text-zinc-500 shrink-0">
                        <Package className="w-4 h-4" />
                      </div>
                    )}

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium text-zinc-100 group-hover:text-amber-200 transition-colors truncate">
                          {mod.name}
                        </span>
                        <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-400">
                          v{mod.version}
                        </span>
                        {(sortMode === 'updated' || sortMode === 'installed') && (() => {
                          const ts = sortMode === 'updated' ? mod.updatedAt : mod.installedAt;
                          if (!ts) return null;
                          const label = sortMode === 'updated' ? 'Updated' : 'Installed';
                          return (
                            <span
                              title={`${label} ${new Date(ts).toLocaleString()}`}
                              className="text-[11px] font-mono text-zinc-400 bg-white/[0.04] px-1.5 py-0.5 rounded"
                            >
                              {label} {formatRelativeTime(ts)}
                            </span>
                          );
                        })()}
                        {isDrifted ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                            <Pin className="w-2.5 h-2.5" />
                            <span>Pinned v{pinnedVer}</span>
                            {!isVanillaProfile && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void onSetModPin(mod.modid, mod.version);
                                }}
                                title={`Update pin to installed v${mod.version}`}
                                className="ml-0.5 px-1 rounded bg-amber-500/20 hover:bg-amber-500/35 text-amber-200 font-semibold cursor-pointer"
                              >
                                Re-pin
                              </button>
                            )}
                          </span>
                        ) : (
                          isPinned && (
                            <span
                              title={`Pinned at v${pinnedVer} in ${activeProfileName}`}
                              className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-amber-500/12 text-amber-300 border border-amber-500/25"
                            >
                              <Pin className="w-2.5 h-2.5" />
                              <span>Pinned</span>
                            </span>
                          )
                        )}
                        <DependencyTooltipBadge
                          evaluated={evaluatedDeps}
                          variant="local"
                        />
                        {isRecentlyUpdated ? (
                          <span className="flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/35 animate-updated-glow transition-all duration-300">
                            <CheckCircle2 className="w-3 h-3 animate-check-pop" />
                            <span>Updated</span>
                          </span>
                        ) : (
                          mod.updateAvailable &&
                          mod.latestVersion && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setPendingUpdateMod(mod);
                              }}
                              disabled={isUpdating}
                              title={
                                isPinned
                                  ? `Pinned at v${pinnedVer} — click to review changelog and manually override`
                                  : 'View changelog and update'
                              }
                              className={
                                isPinned
                                  ? 'flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-white/[0.04] hover:bg-white/[0.08] text-zinc-400 hover:text-zinc-200 border border-white/[0.08] transition-colors cursor-pointer disabled:opacity-70'
                                  : 'flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 transition-colors cursor-pointer disabled:opacity-70'
                              }
                            >
                              {isUpdating ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <ArrowUpCircle className="w-3 h-3" />
                              )}
                              <span>
                                {isUpdating
                                  ? 'Updating...'
                                  : isPinned
                                    ? `v${mod.latestVersion} available (Pinned)`
                                    : `Update to v${mod.latestVersion}`}
                              </span>
                            </button>
                          )
                        )}
                      </div>

                      <div className="flex items-center gap-2 text-xs text-zinc-500 mt-0.5 truncate">
                        {mod.authors.length > 0 && (
                          <span>by {mod.authors.join(', ')}</span>
                        )}
                        {mod.authors.length > 0 && mod.description && <span>•</span>}
                        <span className="truncate">{mod.description || mod.filename}</span>
                      </div>
                    </div>
                  </div>

                  <div
                    className="flex items-center gap-2.5 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      disabled={isVanillaProfile}
                      onClick={() =>
                        void onSetModPin(mod.modid, isPinned ? null : mod.version)
                      }
                      title={
                        isVanillaProfile
                          ? 'Switch to a modded profile to pin mod versions'
                          : isPinned
                            ? `Unpin from v${pinnedVer}`
                            : `Pin at v${mod.version} (protects from Update All)`
                      }
                      className={`p-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                        isPinned
                          ? 'text-amber-400 bg-amber-500/12 hover:bg-amber-500/20'
                          : 'text-zinc-500 hover:text-amber-300 hover:bg-white/[0.06]'
                      }`}
                    >
                      {isPinned ? (
                        <PinOff className="w-3.5 h-3.5" />
                      ) : (
                        <Pin className="w-3.5 h-3.5" />
                      )}
                    </button>

                    {matchedConfig && (
                      <button
                        onClick={() => onConfigureMod(matchedConfig.relPath)}
                        title={`Configure ${matchedConfig.filename}`}
                        className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.06] text-[11px] font-medium text-zinc-300 transition-colors cursor-pointer"
                      >
                        <SlidersHorizontal className="w-3 h-3 text-amber-400" />
                        <span>Config</span>
                      </button>
                    )}

                    <button
                      onClick={() => onToggleMod(mod)}
                      role="switch"
                      aria-checked={mod.enabled}
                      title={
                        mod.enabled
                          ? 'Disable mod (move to ModsDisabled)'
                          : 'Enable mod (move to Mods)'
                      }
                      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ${
                        mod.enabled ? 'bg-amber-500' : 'bg-zinc-700'
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow transition duration-200 ${
                          mod.enabled ? 'translate-x-4' : 'translate-x-0'
                        }`}
                      />
                    </button>

                    <button
                      onClick={() => onDeleteMod(mod)}
                      title="Delete mod zip"
                      className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer opacity-0 group-hover:opacity-100"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {pendingUpdateMod && (
        <ModUpdateChangelogModal
          mod={pendingUpdateMod}
          pinnedVersion={
            pinnedMap.get(pendingUpdateMod.modid.toLowerCase()) ?? null
          }
          activeProfileName={activeProfileName}
          onClose={() => setPendingUpdateMod(null)}
          onConfirmUpdate={handleConfirmUpdate}
        />
      )}

      {(updateAllHoverOpen || updateAllConfirmOpen) &&
        updateAllPhase === 'idle' &&
        unpinnedUpdatableMods.length > 0 &&
        createPortal(
          updateAllConfirmOpen ? (
            <div
              ref={updateAllPopoverRef}
              role="dialog"
              aria-label="Confirm bulk mod update"
              style={{
                position: 'fixed',
                top: updateAllCoords.top,
                left: updateAllCoords.left,
                zIndex: 9999,
              }}
              className="w-80 rounded-xl bg-[#161922]/98 backdrop-blur-md border border-white/[0.12] shadow-2xl p-3.5 text-xs text-zinc-200 animate-scale-in space-y-3"
            >
              <div className="flex items-center gap-2 font-semibold text-zinc-100">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>Update all {unpinnedUpdatableMods.length} mods?</span>
              </div>

              {pinnedUpdatableMods.length > 0 && (
                <div className="p-2 rounded-lg bg-white/[0.04] border border-white/[0.07] flex items-center gap-2 text-[11px] text-zinc-300">
                  <Pin className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>
                    Skipping {pinnedUpdatableMods.length} pinned mod
                    {pinnedUpdatableMods.length === 1 ? '' : 's'} locked in{' '}
                    {activeProfileName}.
                  </span>
                </div>
              )}

              <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-zinc-300 leading-relaxed">
                Updating many mods at once can introduce version mismatches, dependency
                conflicts, or break your modpack and saves. Make sure you know what
                you&apos;re doing before continuing.
              </div>

              <label className="flex items-start gap-2 p-2 rounded-lg bg-white/[0.03] border border-white/[0.06] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={createSnapshotBeforeUpdateAll}
                  onChange={(e) => setCreateSnapshotBeforeUpdateAll(e.target.checked)}
                  className="accent-amber-500 mt-0.5"
                />
                <div className="leading-snug">
                  <div className="font-medium text-zinc-200">
                    Create safety snapshot before updating
                  </div>
                  <div className="text-[11px] text-zinc-500">
                    Lets you roll back immediately if anything breaks.
                  </div>
                </div>
              </label>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setUpdateAllConfirmOpen(false)}
                  className="px-2.5 py-1.5 rounded-lg text-zinc-400 hover:text-zinc-200 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleRunUpdateAll}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold transition-colors cursor-pointer"
                >
                  <ArrowUpCircle className="w-3.5 h-3.5" />
                  <span>Confirm Update All</span>
                </button>
              </div>
            </div>
          ) : (
            <div
              role="tooltip"
              style={{
                position: 'fixed',
                top: updateAllCoords.top,
                left: updateAllCoords.left,
                zIndex: 9999,
              }}
              className="pointer-events-none w-80 rounded-xl bg-[#161922]/98 backdrop-blur-md border border-white/[0.12] shadow-2xl p-3 text-xs text-zinc-200 animate-fade-in space-y-1.5"
            >
              <div className="flex items-center gap-1.5 font-semibold text-amber-300">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Bulk Update Warning</span>
              </div>
              <p className="text-zinc-300 leading-relaxed">
                Updating many mods at once can break your modpack or cause
                incompatibilities. Click to confirm you know what you&apos;re doing.
              </p>
              {pinnedUpdatableMods.length > 0 && (
                <p className="text-[11px] text-zinc-400">
                  Skipping {pinnedUpdatableMods.length} pinned mod
                  {pinnedUpdatableMods.length === 1 ? '' : 's'} locked in{' '}
                  {activeProfileName}.
                </p>
              )}
            </div>
          ),
          document.body
        )}
    </div>
  );
}
