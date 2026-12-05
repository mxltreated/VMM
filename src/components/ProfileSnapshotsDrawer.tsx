import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  HardDrive,
  History,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/tauri';
import { ExportModpackModal } from './ModpackModals';
import { SnapshotRestoreModal } from './SnapshotRestoreModal';
import {
  formatSnapshotBytes,
  formatSnapshotTimestamp,
  getSnapshotTriggerMeta,
} from '../utils/snapshots';
import type {
  GameStatus,
  ModProfile,
  SnapshotCloneResult,
  SnapshotRestoreResult,
  SnapshotStorageStats,
  SnapshotSummary,
} from '../types';

interface ProfileSnapshotsDrawerProps {
  profile: ModProfile | null;
  gameStatus: GameStatus;
  onClose: () => void;
  onSnapshotsChanged: () => Promise<void> | void;
  onRestoreCompleted: (result: SnapshotRestoreResult) => Promise<void> | void;
  onCloneCompleted: (result: SnapshotCloneResult) => Promise<void> | void;
  onError: (msg: string) => void;
}

export function ProfileSnapshotsDrawer({
  profile,
  gameStatus,
  onClose,
  onSnapshotsChanged,
  onRestoreCompleted,
  onCloneCompleted,
  onError,
}: ProfileSnapshotsDrawerProps) {
  const [snapshots, setSnapshots] = useState<SnapshotSummary[]>([]);
  const [stats, setStats] = useState<SnapshotStorageStats | null>(null);
  const [loading, setLoading] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newNote, setNewNote] = useState('');
  const [creating, setCreating] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editNote, setEditNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [cloningSnap, setCloningSnap] = useState<SnapshotSummary | null>(null);
  const [cloneName, setCloneName] = useState('');
  const [cloneRestoreNow, setCloneRestoreNow] = useState(false);
  const [cloneRestoreConfigs, setCloneRestoreConfigs] = useState(true);
  const [cloningBusy, setCloningBusy] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [restoreTarget, setRestoreTarget] = useState<SnapshotSummary | null>(null);
  const [exportTarget, setExportTarget] = useState<SnapshotSummary | null>(null);

  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const profileId = profile?.id ?? null;

  const refreshList = useCallback(async () => {
    if (!profileId) return;
    setLoading(true);
    try {
      const res = await api.listProfileSnapshots(profileId);
      setSnapshots(res.snapshots);
      setStats(res.stats);
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [profileId]);

  useEffect(() => {
    if (!profileId) return;
    setShowCreate(false);
    setEditingId(null);
    setCloningSnap(null);
    setConfirmDeleteId(null);
    void refreshList();
  }, [profileId, refreshList]);

  if (!profile) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      await api.createProfileSnapshot({
        profileId: profile.id,
        label: newLabel.trim() || null,
        note: newNote.trim() || null,
        trigger: 'manual',
      });
      setNewLabel('');
      setNewNote('');
      setShowCreate(false);
      await refreshList();
      await onSnapshotsChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const handleSaveEdit = async (snapshotId: string) => {
    if (!editLabel.trim() || savingEdit) return;
    setSavingEdit(true);
    try {
      await api.updateProfileSnapshotMetadata({
        snapshotId,
        label: editLabel.trim(),
        note: editNote.trim() || null,
      });
      setEditingId(null);
      await refreshList();
      await onSnapshotsChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (snapshotId: string) => {
    setDeletingId(snapshotId);
    try {
      await api.deleteProfileSnapshot(snapshotId);
      setConfirmDeleteId(null);
      await refreshList();
      await onSnapshotsChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setDeletingId(null);
    }
  };

  const handleCloneSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloningSnap || !cloneName.trim() || cloningBusy) return;
    setCloningBusy(true);
    try {
      const res = await api.cloneSnapshotToProfile({
        snapshotId: cloningSnap.id,
        newName: cloneName.trim(),
        restoreNow: cloneRestoreNow,
        restoreConfigs: cloneRestoreNow && cloneRestoreConfigs,
      });
      setCloningSnap(null);
      await refreshList();
      await onCloneCompleted(res);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setCloningBusy(false);
    }
  };

  return (
    <>
      <div className="animate-fade-in fixed inset-0 z-40 flex justify-end bg-black/55 backdrop-blur-xs">
        <div className="animate-slide-right w-full max-w-xl bg-[#12151c] border-l border-white/[0.08] h-full flex flex-col shadow-2xl">
          {/* Header */}
          <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
                <History className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-zinc-100 truncate">
                  {profile.name} — Snapshots
                </h2>
                <p className="text-xs text-zinc-500 flex items-center gap-2 truncate">
                  <span>
                    {snapshots.length} snapshot{snapshots.length === 1 ? '' : 's'}
                  </span>
                  {stats && (
                    <>
                      <span>•</span>
                      <span className="inline-flex items-center gap-1">
                        <HardDrive className="w-3 h-3" />
                        {formatSnapshotBytes(stats.totalDiskBytes)} total deduplicated
                      </span>
                    </>
                  )}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowCreate((v) => !v)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Snapshot</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {showCreate && (
              <form
                onSubmit={handleCreate}
                className="animate-slide-up p-4 rounded-2xl bg-[#141720] border border-amber-500/30 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-semibold text-zinc-100">
                    <Camera className="w-3.5 h-3.5 text-amber-400" />
                    <span>New Offline Snapshot</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowCreate(false)}
                    className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="space-y-1.5">
                  <label className="text-zinc-400">Label (optional)</label>
                  <input
                    type="text"
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder="e.g. Before adding Combat Overhaul"
                    className="w-full bg-[#0e1015] border border-white/[0.07] rounded-lg px-3 py-2 text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/40"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-zinc-400">Note (optional)</label>
                  <textarea
                    rows={2}
                    value={newNote}
                    onChange={(e) => setNewNote(e.target.value)}
                    placeholder="What works or why you took this snapshot..."
                    className="w-full bg-[#0e1015] border border-white/[0.07] rounded-lg px-3 py-2 text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/40 resize-none"
                  />
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-zinc-500">
                    Backs up enabled mod .zips, ModConfig files, and profile settings.
                  </span>
                  <button
                    type="submit"
                    disabled={creating}
                    className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-semibold cursor-pointer"
                  >
                    {creating ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Camera className="w-3.5 h-3.5" />
                    )}
                    <span>{creating ? 'Saving...' : 'Save Snapshot'}</span>
                  </button>
                </div>
              </form>
            )}

            {loading ? (
              <div className="py-16 flex items-center justify-center gap-2 text-xs text-zinc-500">
                <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                <span>Loading snapshots...</span>
              </div>
            ) : snapshots.length === 0 ? (
              <div className="py-14 px-6 text-center rounded-2xl border border-dashed border-white/[0.08] bg-white/[0.02] space-y-2.5">
                <History className="w-8 h-8 text-zinc-600 mx-auto" />
                <div className="text-sm font-medium text-zinc-300">
                  No snapshots yet for {profile.name}
                </div>
                <p className="text-xs text-zinc-500 max-w-sm mx-auto">
                  Take a snapshot anytime before trying new mods, or let VMM save one automatically before Update All and Modpack Imports.
                </p>
                <button
                  type="button"
                  onClick={() => setShowCreate(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-medium text-amber-300 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Take First Snapshot</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {snapshots.map((snap) => {
                  const triggerMeta = getSnapshotTriggerMeta(snap.trigger);
                  const isEditing = editingId === snap.id;
                  const isCloning = cloningSnap?.id === snap.id;
                  const isConfirmDelete = confirmDeleteId === snap.id;

                  const badgeClass =
                    triggerMeta.tone === 'amber'
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                      : triggerMeta.tone === 'sky'
                        ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                        : triggerMeta.tone === 'emerald'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-white/[0.05] text-zinc-300 border-white/[0.08]';

                  return (
                    <div
                      key={snap.id}
                      className="p-4 rounded-2xl bg-[#141720] border border-white/[0.06] hover:border-white/[0.12] transition-colors space-y-3"
                    >
                      {isEditing ? (
                        <div className="space-y-2 text-xs">
                          <input
                            autoFocus
                            type="text"
                            value={editLabel}
                            onChange={(e) => setEditLabel(e.target.value)}
                            className="w-full bg-[#0e1015] border border-amber-500/40 rounded-lg px-3 py-1.5 text-zinc-100 focus:outline-none"
                          />
                          <textarea
                            rows={2}
                            value={editNote}
                            onChange={(e) => setEditNote(e.target.value)}
                            placeholder="Optional note..."
                            className="w-full bg-[#0e1015] border border-white/[0.07] rounded-lg px-3 py-1.5 text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/40 resize-none"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingId(null)}
                              className="px-2.5 py-1 rounded-lg text-zinc-400 hover:text-zinc-200 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={!editLabel.trim() || savingEdit}
                              onClick={() => handleSaveEdit(snap.id)}
                              className="flex items-center gap-1 px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-semibold cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              <span>{savingEdit ? 'Saving...' : 'Save'}</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-sm font-semibold text-zinc-100 truncate">
                                  {snap.label}
                                </h3>
                                <span
                                  className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${badgeClass}`}
                                >
                                  {triggerMeta.label}
                                </span>
                                {snap.gameVersion && (
                                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] text-zinc-400">
                                    VS {snap.gameVersion}
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-zinc-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span>{formatSnapshotTimestamp(snap.createdAtUnix)}</span>
                                <span>•</span>
                                <span>{snap.modCount} mods</span>
                                <span>•</span>
                                <span>{snap.configCount} configs</span>
                                <span>•</span>
                                <span>{formatSnapshotBytes(snap.totalModBytes)}</span>
                              </div>
                              {snap.note && (
                                <p className="text-xs text-zinc-300 pt-1 leading-relaxed">
                                  {snap.note}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(snap.id);
                                  setEditLabel(snap.label);
                                  setEditNote(snap.note ?? '');
                                }}
                                title="Edit label or note"
                                className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmDeleteId(isConfirmDelete ? null : snap.id)
                                }
                                title="Delete snapshot"
                                className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {isConfirmDelete && (
                            <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-between gap-2 text-xs">
                              <span className="text-rose-300">
                                Delete this snapshot permanently?
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-2 py-1 rounded text-zinc-400 hover:text-zinc-200 cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingId === snap.id}
                                  onClick={() => handleDelete(snap.id)}
                                  className="px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 font-semibold cursor-pointer disabled:opacity-50"
                                >
                                  {deletingId === snap.id ? 'Deleting...' : 'Delete'}
                                </button>
                              </div>
                            </div>
                          )}

                          {isCloning && (
                            <form
                              onSubmit={handleCloneSubmit}
                              className="p-3 rounded-xl bg-[#161922] border border-white/[0.08] space-y-2.5 text-xs"
                            >
                              <div className="font-semibold text-zinc-200">
                                Clone Snapshot to New Profile
                              </div>
                              <input
                                autoFocus
                                type="text"
                                value={cloneName}
                                onChange={(e) => setCloneName(e.target.value)}
                                placeholder="New profile name..."
                                className="w-full bg-[#0e1015] border border-white/[0.08] rounded-lg px-3 py-1.5 text-zinc-200 focus:outline-none focus:border-amber-500/40"
                              />
                              <label className="flex items-start gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={cloneRestoreNow}
                                  disabled={gameStatus.running}
                                  onChange={(e) => setCloneRestoreNow(e.target.checked)}
                                  className="accent-amber-500 mt-0.5"
                                />
                                <span className="text-zinc-300">
                                  Switch to new profile and restore its mod files now
                                  {gameStatus.running && (
                                    <span className="block text-[11px] text-rose-300">
                                      Unavailable while Vintage Story is running.
                                    </span>
                                  )}
                                </span>
                              </label>
                              {cloneRestoreNow && snap.configCount > 0 && (
                                <label className="flex items-center gap-2 pl-5 cursor-pointer text-[11px] text-zinc-400">
                                  <input
                                    type="checkbox"
                                    checked={cloneRestoreConfigs}
                                    onChange={(e) => setCloneRestoreConfigs(e.target.checked)}
                                    className="accent-amber-500"
                                  />
                                  <span>Also restore ModConfig files ({snap.configCount})</span>
                                </label>
                              )}
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setCloningSnap(null)}
                                  className="px-2.5 py-1 rounded text-zinc-400 hover:text-zinc-200 cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="submit"
                                  disabled={!cloneName.trim() || cloningBusy}
                                  className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-semibold cursor-pointer"
                                >
                                  {cloningBusy ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  <span>{cloningBusy ? 'Cloning...' : 'Create Clone'}</span>
                                </button>
                              </div>
                            </form>
                          )}

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => setRestoreTarget(snap)}
                              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-semibold text-amber-300 cursor-pointer"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Rollback</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                if (isCloning) {
                                  setCloningSnap(null);
                                } else {
                                  setCloningSnap(snap);
                                  setCloneName(`${snap.profileName} (${snap.label})`);
                                  setCloneRestoreNow(false);
                                  setCloneRestoreConfigs(snap.configCount > 0);
                                }
                              }}
                              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.07] text-xs font-medium text-zinc-200 cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5 text-zinc-400" />
                              <span>Clone to Profile</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => setExportTarget(snap)}
                              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.07] text-xs font-medium text-zinc-200 cursor-pointer"
                            >
                              <Share2 className="w-3.5 h-3.5 text-zinc-400" />
                              <span>Export Modpack</span>
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {restoreTarget && (
        <SnapshotRestoreModal
          snapshot={restoreTarget}
          gameStatus={gameStatus}
          onClose={() => setRestoreTarget(null)}
          onRestored={async (res) => {
            await refreshList();
            await onRestoreCompleted(res);
          }}
          onError={onError}
        />
      )}

      {exportTarget && (
        <ExportModpackModal
          snapshot={exportTarget}
          onClose={() => setExportTarget(null)}
          onError={onError}
        />
      )}
    </>
  );
}
