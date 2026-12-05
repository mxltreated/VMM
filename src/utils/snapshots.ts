import type { SnapshotTrigger } from '../types';

export function formatSnapshotBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function formatSnapshotTimestamp(unixSecs: number): string {
  if (!unixSecs) return 'Unknown time';
  try {
    return new Date(unixSecs * 1000).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return `unix:${unixSecs}`;
  }
}

export function getSnapshotTriggerMeta(trigger: SnapshotTrigger): {
  label: string;
  isAuto: boolean;
  tone: 'amber' | 'sky' | 'emerald' | 'zinc';
} {
  switch (trigger) {
    case 'auto_update_all':
      return { label: 'Auto · Update All', isAuto: true, tone: 'sky' };
    case 'auto_modpack_import':
      return { label: 'Auto · Modpack', isAuto: true, tone: 'sky' };
    case 'auto_pre_rollback':
      return { label: 'Auto · Pre-Rollback', isAuto: true, tone: 'amber' };
    case 'cloned':
      return { label: 'Cloned', isAuto: false, tone: 'emerald' };
    default:
      return { label: 'Manual', isAuto: false, tone: 'zinc' };
  }
}
