import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCog,
  Loader2,
  Package,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api } from '../api/tauri';
import { formatSnapshotTimestamp } from '../utils/snapshots';
import type {
  GameStatus,
  SnapshotRestorePreview,
  SnapshotRestoreResult,
  SnapshotSummary,
} from '../types';

interface SnapshotRestoreModalProps {
  snapshot: SnapshotSummary;
  gameStatus: GameStatus;
  onClose: () => void;
  onRestored: (result: SnapshotRestoreResult) => Promise<void> | void;
  onError: (msg: string) => void;
}

export function SnapshotRestoreModal({
  snapshot,
  gameStatus,
  onClose,
  onRestored,
  onError,
}: SnapshotRestoreModalProps) {
  const [preview, setPreview] = useState<SnapshotRestorePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [restoreConfigs, setRestoreConfigs] = useState(snapshot.configCount > 0);
  const [showConfigFiles, setShowConfigFiles] = useState(false);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    api
      .previewSnapshotRestore(snapshot.id)
      .then((res) => {
        if (cancelled) return;
        setPreview(res);
        setRestoreConfigs(res.snapshot.configCount > 0);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [snapshot.id]);

  const hasMissingBlobs = Boolean(preview && preview.missingBlobs.length > 0);
  const canConfirm =
    !loading && !loadError && !restoring && !gameStatus.running && !hasMissingBlobs;

  const totalModChanges = preview
    ? preview.modsToChangeVersion.length +
      preview.modsToRestore.length +
      preview.modsToEnable.length +
      preview.modsToDisable.length
    : 0;

  const handleConfirm = async () => {
    if (!canConfirm) return;
    setRestoring(true);
    try {
      const result = await api.restoreProfileSnapshot(
        snapshot.id,
        snapshot.configCount > 0 ? restoreConfigs : false
      );
      await onRestored(result);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setRestoring(false);
    }
  };

  return (
    <div className="animate-fade-in fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="animate-scale-in w-full max-w-xl rounded-2xl bg-[#141720] border border-white/[0.08] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
        <div className="px-5 py-4 border-b border-white/[0.06] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
              <RotateCcw className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-zinc-100 truncate">
                Roll Back to &ldquo;{snapshot.label}&rdquo;
              </h2>
              <p className="text-[11px] text-zinc-500 truncate">
                {snapshot.profileName} • {formatSnapshotTimestamp(snapshot.createdAtUnix)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={restoring}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.06] cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {gameStatus.running && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-start gap-2.5 text-rose-300">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">Vintage Story is currently running</div>
                <div className="opacity-90 mt-0.5">
                  Close the game before rolling back so mod files in <span className="font-mono">Mods/</span> aren&apos;t locked.
                </div>
              </div>
            </div>
          )}

          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-zinc-400">
              <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
              <span>Comparing snapshot against your installed mods and configs...</span>
            </div>
          ) : loadError ? (
            <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-rose-300">
              {loadError}
            </div>
          ) : (
            preview && (
              <>
                {preview.willSwitchProfile && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 flex items-start gap-2.5 text-amber-200">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      Rolling back will switch your active profile to{' '}
                      <span className="font-semibold">{preview.targetProfileName}</span>.
                    </div>
                  </div>
                )}

                {hasMissingBlobs && (
                  <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 space-y-1 text-rose-300">
                    <div className="font-semibold flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                      <span>Missing backup blobs ({preview.missingBlobs.length})</span>
                    </div>
                    <p className="text-[11px] opacity-90">
                      This snapshot cannot be restored because some backed-up files are missing from disk:
                    </p>
                    <ul className="list-disc pl-5 text-[11px] font-mono">
                      {preview.missingBlobs.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {totalModChanges === 0 && preview.configsChanged.length === 0 ? (
                  <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center gap-2.5 text-emerald-300">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>
                      Your current mods and configs already match this snapshot. Rolling back will still sync profile settings.
                    </span>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {preview.modsToChangeVersion.length > 0 && (
                      <DiffSection
                        title={`Version / File Changes (${preview.modsToChangeVersion.length})`}
                        tone="amber"
                      >
                        {preview.modsToChangeVersion.map((m) => (
                          <div
                            key={`${m.modid}-${m.snapshotFilename}`}
                            className="flex items-center justify-between gap-2 py-1"
                          >
                            <span className="text-zinc-200 font-medium truncate">
                              {m.name}
                            </span>
                            <span className="flex items-center gap-1.5 font-mono text-[11px] shrink-0">
                              <span className="text-zinc-400">v{m.currentVersion}</span>
                              <ArrowRight className="w-3 h-3 text-amber-400" />
                              <span className="text-amber-300 font-semibold">
                                v{m.snapshotVersion}
                              </span>
                            </span>
                          </div>
                        ))}
                      </DiffSection>
                    )}

                    {preview.modsToRestore.length > 0 && (
                      <DiffSection
                        title={`Restore Missing Mods from Backup (${preview.modsToRestore.length})`}
                        tone="emerald"
                      >
                        {preview.modsToRestore.map((m) => (
                          <div
                            key={`${m.modid}-${m.filename}`}
                            className="flex items-center justify-between gap-2 py-1"
                          >
                            <span className="text-zinc-200 truncate">{m.name}</span>
                            <span className="font-mono text-[11px] text-emerald-300 shrink-0">
                              + v{m.version}
                            </span>
                          </div>
                        ))}
                      </DiffSection>
                    )}

                    {preview.modsToEnable.length > 0 && (
                      <DiffSection
                        title={`Re-enable Disabled Mods (${preview.modsToEnable.length})`}
                        tone="emerald"
                      >
                        {preview.modsToEnable.map((m) => (
                          <div
                            key={`${m.modid}-${m.filename}`}
                            className="flex items-center justify-between gap-2 py-1"
                          >
                            <span className="text-zinc-200 truncate">{m.name}</span>
                            <span className="font-mono text-[11px] text-emerald-300 shrink-0">
                              v{m.version}
                            </span>
                          </div>
                        ))}
                      </DiffSection>
                    )}

                    {preview.modsToDisable.length > 0 && (
                      <DiffSection
                        title={`Move Newer Mods to ModsDisabled (${preview.modsToDisable.length})`}
                        subtitle="Non-destructive: kept in ModsDisabled/ so other profiles won't lose them."
                        tone="zinc"
                      >
                        {preview.modsToDisable.map((m) => (
                          <div
                            key={`${m.modid}-${m.filename}`}
                            className="flex items-center justify-between gap-2 py-1"
                          >
                            <span className="text-zinc-300 truncate">{m.name}</span>
                            <span className="font-mono text-[11px] text-zinc-500 shrink-0">
                              v{m.version} → ModsDisabled
                            </span>
                          </div>
                        ))}
                      </DiffSection>
                    )}
                  </div>
                )}

                {/* ModConfig Restore Toggle */}
                <div className="p-3.5 rounded-xl bg-[#161922] border border-white/[0.06] space-y-2.5">
                  <label
                    className={`flex items-start gap-2.5 ${
                      snapshot.configCount > 0 ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={snapshot.configCount > 0 && restoreConfigs}
                      disabled={snapshot.configCount === 0}
                      onChange={(e) => setRestoreConfigs(e.target.checked)}
                      className="accent-amber-500 mt-0.5"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 text-zinc-200 font-medium">
                        <FileCog className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span>Also restore ModConfig files</span>
                      </div>
                      <div className="text-[11px] text-zinc-500 mt-0.5">
                        {snapshot.configCount === 0
                          ? 'No ModConfig files were present when this snapshot was taken.'
                          : `${preview.configsChanged.length} changed, ${preview.configsUnchangedCount} unchanged. Configs added after this snapshot are left untouched.`}
                      </div>
                    </div>
                  </label>

                  {preview.configsChanged.length > 0 && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowConfigFiles((v) => !v)}
                        className="flex items-center gap-1 text-[11px] text-amber-300 hover:underline cursor-pointer"
                      >
                        {showConfigFiles ? (
                          <ChevronDown className="w-3 h-3" />
                        ) : (
                          <ChevronRight className="w-3 h-3" />
                        )}
                        <span>
                          {showConfigFiles ? 'Hide' : 'View'} {preview.configsChanged.length} changed config
                          {preview.configsChanged.length === 1 ? '' : 's'}
                        </span>
                      </button>
                      {showConfigFiles && (
                        <div className="mt-2 max-h-28 overflow-y-auto rounded-lg bg-[#0e1015] border border-white/[0.05] p-2 space-y-1 font-mono text-[11px] text-zinc-400">
                          {preview.configsChanged.map((rel) => (
                            <div key={rel} className="truncate">
                              {rel}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06] flex items-start gap-2.5 text-[11px] text-zinc-400">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>
                    A safety snapshot of your current state will be saved automatically before applying this rollback.
                  </span>
                </div>
              </>
            )
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-white/[0.06] bg-[#12151c] flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 text-[11px] text-zinc-500">
            <Package className="w-3.5 h-3.5" />
            <span>{snapshot.modCount} mods in snapshot</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={restoring}
              className="px-3 py-1.5 rounded-lg text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={!canConfirm}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 text-xs font-semibold cursor-pointer"
            >
              {restoring ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RotateCcw className="w-3.5 h-3.5" />
              )}
              <span>{restoring ? 'Rolling Back...' : 'Confirm Rollback'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function DiffSection({
  title,
  subtitle,
  tone,
  children,
}: {
  title: string;
  subtitle?: string;
  tone: 'amber' | 'emerald' | 'zinc';
  children: React.ReactNode;
}) {
  const borderClass =
    tone === 'amber'
      ? 'border-amber-500/25'
      : tone === 'emerald'
        ? 'border-emerald-500/25'
        : 'border-white/[0.06]';
  const titleClass =
    tone === 'amber'
      ? 'text-amber-300'
      : tone === 'emerald'
        ? 'text-emerald-300'
        : 'text-zinc-300';

  return (
    <div className={`rounded-xl bg-[#161922] border ${borderClass} p-3 space-y-1.5`}>
      <div className={`text-[11px] font-semibold ${titleClass}`}>{title}</div>
      {subtitle && <div className="text-[11px] text-zinc-500">{subtitle}</div>}
      <div className="max-h-36 overflow-y-auto divide-y divide-white/[0.04] pr-1">
        {children}
      </div>
    </div>
  );
}
