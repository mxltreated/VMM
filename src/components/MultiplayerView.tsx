import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import {
  AlertTriangle,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  FileArchive,
  FolderOpen,
  Globe,
  Layers,
  Loader2,
  Lock,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Send,
  Server,
  ShieldCheck,
  Square,
  Sun,
  Terminal,
  Trash2,
  UserPlus,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { api } from '../api/tauri';
import { parseP2pInviteInput } from '../utils/invite';
import { formatSnapshotBytes, formatSnapshotTimestamp } from '../utils/snapshots';
import type {
  GameStatus,
  LocalMod,
  ModProfile,
  ModpackImportPreview,
  P2pStatus,
  SavedServer,
  ServerBundleExportResult,
  ServerConfigSummary,
  ServerLogEvent,
  ServerStatus,
} from '../types';

type MultiplayerSubTab = 'servers' | 'p2p' | 'dedicated';

interface MultiplayerViewProps {
  activeProfile: ModProfile | null;
  profiles: ModProfile[];
  localMods: LocalMod[];
  gameStatus: GameStatus;
  onProfileStateChanged: () => Promise<void>;
  onError: (msg: string) => void;
}

export function MultiplayerView({
  activeProfile,
  profiles,
  localMods,
  gameStatus,
  onProfileStateChanged,
  onError,
}: MultiplayerViewProps) {
  const [subTab, setSubTab] = useState<MultiplayerSubTab>('servers');
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  // --- Saved Servers & Direct Connect ---
  const [savedServers, setSavedServers] = useState<SavedServer[]>([]);
  const [directAddress, setDirectAddress] = useState('');
  const [connectingDirect, setConnectingDirect] = useState(false);
  const [joiningServerId, setJoiningServerId] = useState<string | null>(null);
  const [syncingServerId, setSyncingServerId] = useState<string | null>(null);
  const [confirmDeleteServerId, setConfirmDeleteServerId] = useState<string | null>(null);
  const [showServerForm, setShowServerForm] = useState(false);
  const [editingServerId, setEditingServerId] = useState<string | null>(null);
  const [srvName, setSrvName] = useState('');
  const [srvAddress, setSrvAddress] = useState('');
  const [srvProfileId, setSrvProfileId] = useState('');
  const [srvModpackUrl, setSrvModpackUrl] = useState('');
  const [srvNotes, setSrvNotes] = useState('');
  const [savingServer, setSavingServer] = useState(false);

  // --- P2P Co-op ---
  const [p2pStatus, setP2pStatus] = useState<P2pStatus>({
    active: false,
    mode: 'idle',
    roomCode: null,
    localAddress: null,
    connectedPeers: 0,
  });
  const [joinInput, setJoinInput] = useState('');
  const [busyP2p, setBusyP2p] = useState(false);
  const [showRoomCode, setShowRoomCode] = useState(false);
  const [includePasswordInInvite, setIncludePasswordInInvite] = useState(false);
  const [invitePreview, setInvitePreview] = useState<ModpackImportPreview | null>(null);
  const [loadingInvitePreview, setLoadingInvitePreview] = useState(false);
  const [invitePreviewError, setInvitePreviewError] = useState<string | null>(null);
  const [syncingInviteAndJoining, setSyncingInviteAndJoining] = useState(false);

  // --- Dedicated Server ---
  const [serverStatus, setServerStatus] = useState<ServerStatus>({
    running: false,
    pid: null,
    port: 42420,
    exePath: null,
    dataPath: null,
    onlinePlayers: [],
  });
  const [serverConfig, setServerConfig] = useState<ServerConfigSummary>({
    serverName: 'Vintage Story Server',
    port: 42420,
    maxClients: 16,
    password: '',
    allowPvp: true,
    whitelistMode: 0,
  });
  const [logs, setLogs] = useState<ServerLogEvent[]>([]);
  const [commandInput, setCommandInput] = useState('');
  const [playerTarget, setPlayerTarget] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [busyServer, setBusyServer] = useState(false);
  const [savingConfig, setSavingConfig] = useState(false);
  const [rawMode, setRawMode] = useState(false);
  const [rawConfigText, setRawConfigText] = useState('');
  const [loadingRaw, setLoadingRaw] = useState(false);
  const [configSaved, setConfigSaved] = useState(false);
  const [showServerPassword, setShowServerPassword] = useState(false);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  // --- Server Bundle Exporter ---
  const [includeBundleConfigs, setIncludeBundleConfigs] = useState(true);
  const [showSkippedClientMods, setShowSkippedClientMods] = useState(false);
  const [exportingBundle, setExportingBundle] = useState(false);
  const [bundleResult, setBundleResult] = useState<ServerBundleExportResult | null>(null);

  const refreshAll = useCallback(async () => {
    try {
      const [p2p, srv, cfg, recentLogs, servers] = await Promise.all([
        api.getP2pStatus(),
        api.getServerStatus(),
        api.getServerConfig().catch(() => null),
        api.getServerLogs(),
        api.listSavedServers().catch(() => []),
      ]);
      setP2pStatus(p2p);
      setServerStatus(srv);
      if (cfg) {
        setServerConfig(cfg);
      }
      setLogs(recentLogs);
      setSavedServers(servers);
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    api
      .onServerLog((ev) => {
        setLogs((prev) => [...prev.slice(-399), ev]);
      })
      .then((fn) => {
        unlisten = fn;
      });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [logs]);

  useEffect(() => {
    if (!serverStatus.running && !p2pStatus.active) return;
    const timer = setInterval(() => {
      if (serverStatus.running) {
        api.getServerStatus().then(setServerStatus).catch(() => {});
      }
      if (p2pStatus.active) {
        api.getP2pStatus().then(setP2pStatus).catch(() => {});
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [serverStatus.running, p2pStatus.active]);

  const parsedInvite = useMemo(() => parseP2pInviteInput(joinInput), [joinInput]);

  useEffect(() => {
    const code = parsedInvite.modpackCode;
    if (!code) {
      setInvitePreview(null);
      setInvitePreviewError(null);
      setLoadingInvitePreview(false);
      return;
    }

    let cancelled = false;
    setLoadingInvitePreview(true);
    setInvitePreviewError(null);
    const timer = window.setTimeout(() => {
      api
        .previewModpackImport(code)
        .then((res) => {
          if (!cancelled) setInvitePreview(res);
        })
        .catch((err) => {
          if (!cancelled) {
            setInvitePreview(null);
            setInvitePreviewError(err instanceof Error ? err.message : String(err));
          }
        })
        .finally(() => {
          if (!cancelled) setLoadingInvitePreview(false);
        });
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [parsedInvite.modpackCode]);

  const modAudit = useMemo(() => {
    const enabledIds = new Set(
      (activeProfile?.enabledModids ?? []).map((id) => id.toLowerCase())
    );
    const byId = new Map<string, LocalMod>();
    for (const m of localMods) {
      const key = m.modid.toLowerCase();
      if (!enabledIds.has(key)) continue;
      const existing = byId.get(key);
      if (!existing || (!existing.enabled && m.enabled)) {
        byId.set(key, m);
      }
    }
    const universal: LocalMod[] = [];
    const serverOnly: LocalMod[] = [];
    const clientOnly: LocalMod[] = [];
    for (const m of byId.values()) {
      const side = (m.side || 'Universal').trim().toLowerCase();
      if (side === 'client') {
        clientOnly.push(m);
      } else if (side === 'server') {
        serverOnly.push(m);
      } else {
        universal.push(m);
      }
    }
    clientOnly.sort((a, b) => a.name.localeCompare(b.name));
    return { universal, serverOnly, clientOnly };
  }, [activeProfile, localMods]);

  const copyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  // --- Saved Servers Handlers ---
  const openAddServerForm = (prefillAddress = '') => {
    setEditingServerId(null);
    setSrvName('');
    setSrvAddress(prefillAddress);
    setSrvProfileId(activeProfile?.id ?? '');
    setSrvModpackUrl('');
    setSrvNotes('');
    setShowServerForm(true);
  };

  const openEditServerForm = (srv: SavedServer) => {
    setEditingServerId(srv.id);
    setSrvName(srv.name);
    setSrvAddress(srv.address);
    setSrvProfileId(srv.linkedProfileId ?? '');
    setSrvModpackUrl(srv.modpackUrl ?? '');
    setSrvNotes(srv.notes ?? '');
    setShowServerForm(true);
  };

  const handleSaveServerForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!srvName.trim() || !srvAddress.trim() || savingServer) return;
    setSavingServer(true);
    try {
      const list = await api.saveSavedServer({
        id: editingServerId,
        name: srvName.trim(),
        address: srvAddress.trim(),
        linkedProfileId: srvProfileId || null,
        modpackUrl: srvModpackUrl.trim() || null,
        notes: srvNotes.trim() || null,
      });
      setSavedServers(list);
      setShowServerForm(false);
      setEditingServerId(null);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingServer(false);
    }
  };

  const handleDeleteServer = async (serverId: string) => {
    try {
      const list = await api.deleteSavedServer(serverId);
      setSavedServers(list);
      setConfirmDeleteServerId(null);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDirectConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!directAddress.trim() || connectingDirect) return;
    setConnectingDirect(true);
    try {
      await api.joinServer(directAddress.trim());
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnectingDirect(false);
    }
  };

  const handleJoinSavedServer = async (srv: SavedServer) => {
    if (joiningServerId) return;
    setJoiningServerId(srv.id);
    try {
      await api.joinSavedServer(srv.id);
      const list = await api.listSavedServers();
      setSavedServers(list);
      await onProfileStateChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setJoiningServerId(null);
    }
  };

  const handleSyncSavedServerPack = async (srv: SavedServer) => {
    if (!srv.modpackUrl || syncingServerId) return;
    setSyncingServerId(srv.id);
    try {
      const linked = profiles.find((p) => p.id === srv.linkedProfileId);
      const targetName = linked && !linked.isBuiltin ? linked.name : srv.name;
      const res = await api.applyModpackImport({
        source: srv.modpackUrl,
        profileName: targetName,
        restoreConfigs: false,
        expectedManifestHash: null,
        reuseExistingProfile: true,
      });
      if (srv.linkedProfileId !== res.profile.id) {
        const updated = await api.saveSavedServer({
          id: srv.id,
          name: srv.name,
          address: srv.address,
          linkedProfileId: res.profile.id,
          modpackUrl: srv.modpackUrl,
          notes: srv.notes,
        });
        setSavedServers(updated);
      }
      await onProfileStateChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingServerId(null);
    }
  };

  // --- P2P Handlers ---
  const handleStartP2pHost = async () => {
    setBusyP2p(true);
    try {
      const st = await api.startP2pHost(serverConfig.port);
      setP2pStatus(st);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyP2p(false);
    }
  };

  const handleStopP2p = async () => {
    setBusyP2p(true);
    try {
      const st = await api.stopP2p();
      setP2pStatus(st);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyP2p(false);
    }
  };

  const handleJoinP2pRoom = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const roomCode = parsedInvite.roomCode ?? joinInput.trim();
    if (!roomCode) return;
    setBusyP2p(true);
    try {
      const st = await api.joinP2pRoom({
        roomCode,
        preferredPort: 42420,
        launchGame: true,
      });
      setP2pStatus(st);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyP2p(false);
    }
  };

  const handleSyncInviteAndConnect = async () => {
    if (!parsedInvite.roomCode || !parsedInvite.modpackCode || !invitePreview) return;
    if (gameStatus.running) {
      onError('Close Vintage Story before syncing a Co-op modpack profile.');
      return;
    }
    setSyncingInviteAndJoining(true);
    try {
      await api.applyModpackImport({
        source: parsedInvite.modpackCode,
        profileName: `${invitePreview.manifest.name} (Co-op)`,
        restoreConfigs: false,
        expectedManifestHash: invitePreview.manifestHash,
        reuseExistingProfile: true,
      });
      await onProfileStateChanged();
      const st = await api.joinP2pRoom({
        roomCode: parsedInvite.roomCode,
        preferredPort: 42420,
        launchGame: true,
      });
      setP2pStatus(st);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSyncingInviteAndJoining(false);
    }
  };

  const handleCopyFullInvite = async () => {
    if (!p2pStatus.roomCode) return;
    try {
      let packCode = '';
      if (activeProfile) {
        packCode = await api.generateModpackCode({
          profileId: activeProfile.id,
          packName: activeProfile.name,
        });
      }
      const lines = [
        `Join my Vintage Story P2P Room!`,
        `Room Code (VMM -> Multiplayer -> Join): ${p2pStatus.roomCode}`,
        includePasswordInInvite && serverConfig.password
          ? `Server Password: ${serverConfig.password}`
          : null,
        packCode ? `Modpack Code (VMM -> Profiles -> Import): ${packCode}` : null,
      ].filter(Boolean);
      await copyText('full-invite', lines.join('\n'));
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  // --- Dedicated Server Handlers ---
  const handleStartServer = async () => {
    setBusyServer(true);
    try {
      await api.saveServerConfig(serverConfig);
      const st = await api.startDedicatedServer({
        port: serverConfig.port,
        maxClients: serverConfig.maxClients,
      });
      setServerStatus(st);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyServer(false);
    }
  };

  const handleRestartServer = async () => {
    setBusyServer(true);
    try {
      await api.saveServerConfig(serverConfig);
      const st = await api.restartDedicatedServer({
        port: serverConfig.port,
        maxClients: serverConfig.maxClients,
      });
      setServerStatus(st);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyServer(false);
    }
  };

  const handleStopServer = async () => {
    setBusyServer(true);
    try {
      const st = await api.stopDedicatedServer();
      setServerStatus(st);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyServer(false);
    }
  };

  const handleToggleRawMode = async () => {
    if (rawMode) {
      setRawMode(false);
      return;
    }
    setLoadingRaw(true);
    try {
      const raw = await api.getServerConfigRaw();
      setRawConfigText(raw);
      setRawMode(true);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingRaw(false);
    }
  };

  const handleSaveConfig = async () => {
    setSavingConfig(true);
    try {
      if (rawMode) {
        const updated = await api.saveServerConfigRaw(rawConfigText);
        setServerConfig(updated);
      } else {
        const normalized = {
          ...serverConfig,
          port: serverConfig.port > 0 ? serverConfig.port : 42420,
          maxClients: serverConfig.maxClients > 0 ? serverConfig.maxClients : 16,
        };
        setServerConfig(normalized);
        await api.saveServerConfig(normalized);
      }
      setConfigSaved(true);
      setTimeout(() => setConfigSaved(false), 2000);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingConfig(false);
    }
  };

  const sendAdminCmd = async (cmd: string) => {
    if (!serverStatus.running || !cmd.trim()) return;
    try {
      await api.sendServerCommand(cmd.trim());
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSendCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commandInput.trim() || !serverStatus.running) return;
    const cmd = commandInput.trim();
    setCommandInput('');
    await sendAdminCmd(cmd);
  };

  const handleExportServerZip = async () => {
    if (!activeProfile || exportingBundle) return;
    const safeBase =
      activeProfile.name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-') || 'server';
    const dest = await saveDialog({
      defaultPath: `${safeBase}-server-bundle.zip`,
      filters: [{ name: 'Server Mod Bundle', extensions: ['zip'] }],
    });
    if (!dest) return;
    setExportingBundle(true);
    try {
      const res = await api.exportServerBundle({
        profileId: activeProfile.id,
        destPath: dest,
        asFolder: false,
        includeConfigs: includeBundleConfigs,
      });
      setBundleResult(res);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setExportingBundle(false);
    }
  };

  const handleExportServerFolder = async () => {
    if (!activeProfile || exportingBundle) return;
    const dest = await openDialog({
      multiple: false,
      directory: true,
      title: 'Select External Server Data Folder (Mods/ will be synced inside)',
    });
    if (typeof dest !== 'string') return;
    setExportingBundle(true);
    try {
      const res = await api.exportServerBundle({
        profileId: activeProfile.id,
        destPath: dest,
        asFolder: true,
        includeConfigs: includeBundleConfigs,
      });
      setBundleResult(res);
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setExportingBundle(false);
    }
  };

  const onlinePlayers = serverStatus.onlinePlayers ?? [];
  const inviteSyncCounts = useMemo(() => {
    if (!invitePreview) return null;
    let installed = 0;
    let downloadable = 0;
    let missing = 0;
    for (const item of invitePreview.items) {
      if (item.status === 'installed') installed += 1;
      else if (item.status === 'downloadable') downloadable += 1;
      else missing += 1;
    }
    return { installed, downloadable, missing };
  }, [invitePreview]);

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-5 max-w-5xl">
      {/* Sub-navigation bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-2 rounded-2xl bg-[#141720] border border-white/[0.06]">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab('servers')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
              subTab === 'servers'
                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>Servers</span>
            {savedServers.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full bg-white/[0.08] text-[10px] text-zinc-200 tabular-nums">
                {savedServers.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSubTab('p2p')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
              subTab === 'p2p'
                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>P2P Co-op</span>
            {p2pStatus.active && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-[10px] font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span>{p2pStatus.mode === 'host' ? 'Host' : 'Connected'}</span>
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSubTab('dedicated')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
              subTab === 'dedicated'
                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            <span>Dedicated Server</span>
            {serverStatus.running && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-[10px] font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span>
                  Running
                  {onlinePlayers.length > 0 ? ` · ${onlinePlayers.length}` : ''}
                </span>
              </span>
            )}
          </button>
        </div>

        <div className="px-2 text-xs text-zinc-400">
          Active Profile:{' '}
          <span className="text-amber-300 font-medium">
            {activeProfile
              ? `${activeProfile.name} (${activeProfile.enabledModids.length})`
              : 'Default'}
          </span>
        </div>
      </div>

      {/* TAB 1: SERVERS */}
      {subTab === 'servers' && (
        <div className="space-y-4">
          {/* Direct Connect Bar */}
          <form
            onSubmit={handleDirectConnect}
            className="p-4 rounded-2xl bg-[#141720] border border-white/[0.06] flex flex-wrap items-center gap-2.5 text-xs"
          >
            <div className="flex items-center gap-2 text-zinc-300 font-medium pr-1">
              <Globe className="w-4 h-4 text-amber-400" />
              <span>Direct Connect</span>
            </div>
            <input
              type="text"
              value={directAddress}
              onChange={(e) => setDirectAddress(e.target.value)}
              placeholder="play.example.com:42420 or 127.0.0.1:42420"
              className="flex-1 min-w-[220px] bg-[#0e1015] border border-white/[0.08] rounded-lg px-3 py-2 font-mono text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500/40"
            />
            <button
              type="submit"
              disabled={!directAddress.trim() || connectingDirect}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-semibold cursor-pointer"
            >
              {connectingDirect ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
              <span>Connect</span>
            </button>
            <button
              type="button"
              onClick={() => openAddServerForm(directAddress.trim())}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.07] text-zinc-200 font-medium cursor-pointer"
            >
              <Bookmark className="w-3.5 h-3.5 text-amber-400" />
              <span>Bookmark</span>
            </button>
          </form>

          {/* Saved Servers Header & Add/Edit Form */}
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">Saved Servers</h3>
              <p className="text-xs text-zinc-500">
                Link each server to a VMM profile for 1-click profile switching &amp; joining.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                showServerForm ? setShowServerForm(false) : openAddServerForm()
              }
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-xs font-semibold text-amber-300 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showServerForm ? 'Close Form' : 'Add Server'}</span>
            </button>
          </div>

          {showServerForm && (
            <form
              onSubmit={handleSaveServerForm}
              className="animate-slide-up p-5 rounded-2xl bg-[#141720] border border-amber-500/30 space-y-3.5 text-xs"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-semibold text-zinc-100">
                  {editingServerId ? 'Edit Saved Server' : 'Add Saved Server'}
                </h4>
                <button
                  type="button"
                  onClick={() => setShowServerForm(false)}
                  className="text-zinc-500 hover:text-zinc-200 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-zinc-400 mb-1">Server Name</label>
                  <input
                    type="text"
                    value={srvName}
                    onChange={(e) => setSrvName(e.target.value)}
                    placeholder="e.g. Homestead SMP"
                    className="w-full bg-[#0e1015] border border-white/[0.08] rounded-lg px-3 py-2 text-zinc-200 focus:outline-none focus:border-amber-500/40"
                  />
                </div>
                <div>
                  <label className="block text-zinc-400 mb-1">Address (host:port)</label>
                  <input
                    type="text"
                    value={srvAddress}
                    onChange={(e) => setSrvAddress(e.target.value)}
                    placeholder="play.example.com:42420"
                    className="w-full bg-[#0e1015] border border-white/[0.08] rounded-lg px-3 py-2 font-mono text-zinc-200 focus:outline-none focus:border-amber-500/40"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-zinc-400 mb-1">Linked VMM Profile (optional)</label>
                  <select
                    value={srvProfileId}
                    onChange={(e) => setSrvProfileId(e.target.value)}
                    className="w-full bg-[#0e1015] border border-white/[0.08] rounded-lg px-3 py-2 text-zinc-200 focus:outline-none focus:border-amber-500/40"
                  >
                    <option value="">Use currently active profile</option>
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.enabledModids.length} mods)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-zinc-400 mb-1">
                    Modpack Sync URL or <span className="font-mono">vmm1:</span> Code (optional)
                  </label>
                  <input
                    type="text"
                    value={srvModpackUrl}
                    onChange={(e) => setSrvModpackUrl(e.target.value)}
                    placeholder="https://... or vmm1:..."
                    className="w-full bg-[#0e1015] border border-white/[0.08] rounded-lg px-3 py-2 font-mono text-zinc-200 focus:outline-none focus:border-amber-500/40"
                  />
                </div>
              </div>

              <div>
                <label className="block text-zinc-400 mb-1">Notes (optional)</label>
                <input
                  type="text"
                  value={srvNotes}
                  onChange={(e) => setSrvNotes(e.target.value)}
                  placeholder="e.g. Weekly wipe Sundays, VS 1.22.7"
                  className="w-full bg-[#0e1015] border border-white/[0.08] rounded-lg px-3 py-2 text-zinc-200 focus:outline-none focus:border-amber-500/40"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowServerForm(false)}
                  className="px-3 py-1.5 rounded-lg text-zinc-400 hover:text-zinc-200 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!srvName.trim() || !srvAddress.trim() || savingServer}
                  className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-semibold cursor-pointer"
                >
                  {savingServer ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>{editingServerId ? 'Save Changes' : 'Save Server'}</span>
                </button>
              </div>
            </form>
          )}

          {savedServers.length === 0 ? (
            <div className="py-12 px-6 text-center rounded-2xl border border-dashed border-white/[0.08] bg-white/[0.02] space-y-2">
              <Server className="w-8 h-8 text-zinc-600 mx-auto" />
              <div className="text-sm font-medium text-zinc-300">No saved servers yet</div>
              <p className="text-xs text-zinc-500 max-w-md mx-auto">
                Bookmark servers you play on regularly and link each one to its mod profile so VMM switches mods automatically before launching.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {savedServers.map((srv) => {
                const linked = profiles.find((p) => p.id === srv.linkedProfileId) ?? null;
                const willSwitch =
                  Boolean(linked) && linked!.id !== (activeProfile?.id ?? 'default');
                const switchBlocked = willSwitch && gameStatus.running;
                const isConfirmDelete = confirmDeleteServerId === srv.id;

                return (
                  <div
                    key={srv.id}
                    className="p-4 rounded-2xl bg-[#141720] border border-white/[0.06] hover:border-white/[0.12] transition-colors flex flex-col justify-between gap-3 text-xs"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h4 className="text-sm font-semibold text-zinc-100 truncate">
                            {srv.name}
                          </h4>
                          <div className="flex items-center gap-1.5 text-[11px] font-mono text-zinc-400 mt-0.5">
                            <span className="truncate">{srv.address}</span>
                            <button
                              type="button"
                              onClick={() => copyText(`srv-addr-${srv.id}`, srv.address)}
                              title="Copy server address"
                              className="p-0.5 rounded hover:bg-white/[0.08] text-zinc-500 hover:text-zinc-200 cursor-pointer"
                            >
                              {copiedKey === `srv-addr-${srv.id}` ? (
                                <Check className="w-3 h-3 text-emerald-400" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditServerForm(srv)}
                            title="Edit server"
                            className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-white/[0.06] cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDeleteServerId(isConfirmDelete ? null : srv.id)
                            }
                            title="Delete server"
                            className="p-1.5 rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {linked ? (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-medium ${
                              willSwitch
                                ? 'bg-amber-500/12 border-amber-500/30 text-amber-300'
                                : 'bg-emerald-500/12 border-emerald-500/25 text-emerald-300'
                            }`}
                          >
                            <Layers className="w-2.5 h-2.5" />
                            <span>
                              {linked.name}
                              {willSwitch ? ' (auto-switch)' : ' (active)'}
                            </span>
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/[0.06] text-[10px] text-zinc-400">
                            Uses active profile
                          </span>
                        )}

                        {srv.lastPlayedUnix && (
                          <span className="text-[10px] text-zinc-500">
                            Last played {formatSnapshotTimestamp(srv.lastPlayedUnix)}
                          </span>
                        )}
                      </div>

                      {srv.notes && (
                        <p className="text-[11px] text-zinc-400 leading-relaxed">{srv.notes}</p>
                      )}
                    </div>

                    {isConfirmDelete ? (
                      <div className="p-2 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-between gap-2">
                        <span className="text-rose-300 text-[11px]">Remove bookmark?</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteServerId(null)}
                            className="px-2 py-1 rounded text-zinc-400 hover:text-zinc-200 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteServer(srv.id)}
                            className="px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 font-semibold cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-end gap-2 pt-1">
                        {srv.modpackUrl && (
                          <button
                            type="button"
                            disabled={syncingServerId === srv.id || gameStatus.running}
                            onClick={() => handleSyncSavedServerPack(srv)}
                            title={
                              gameStatus.running
                                ? 'Close Vintage Story before syncing modpack'
                                : 'Sync mods from server modpack URL'
                            }
                            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.07] text-zinc-200 font-medium cursor-pointer disabled:opacity-45"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 text-emerald-400 ${
                                syncingServerId === srv.id ? 'animate-spin' : ''
                              }`}
                            />
                            <span>Sync Pack</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={joiningServerId === srv.id || switchBlocked}
                          onClick={() => handleJoinSavedServer(srv)}
                          title={
                            switchBlocked
                              ? 'Close Vintage Story before switching profiles'
                              : willSwitch
                                ? `Switch to ${linked?.name} and launch`
                                : 'Launch Vintage Story and connect'
                          }
                          className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-zinc-950 font-semibold cursor-pointer"
                        >
                          {joiningServerId === srv.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5 fill-current" />
                          )}
                          <span>{willSwitch ? 'Switch & Play' : 'Play'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: P2P CO-OP */}
      {subTab === 'p2p' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Host P2P Room */}
            <div className="p-5 rounded-2xl bg-[#141720] border border-white/[0.06] space-y-3.5 text-xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-sm font-semibold text-zinc-100">
                    Host Encrypted P2P Room
                  </h3>
                </div>
                {p2pStatus.active && p2pStatus.mode === 'host' && (
                  <span className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-[11px] font-medium">
                    <Users className="w-3 h-3" />
                    {p2pStatus.connectedPeers} peer{p2pStatus.connectedPeers === 1 ? '' : 's'}
                  </span>
                )}
              </div>

              <p className="text-zinc-400 leading-relaxed">
                Creates a zero-download, TLS 1.3 encrypted peer-to-peer tunnel to port{' '}
                <span className="font-mono text-zinc-200">{serverConfig.port}</span>. No VPN or router port-forwarding needed.
              </p>

              {p2pStatus.active && p2pStatus.mode === 'host' && p2pStatus.roomCode ? (
                <div className="space-y-2.5">
                  <div className="p-2.5 rounded-xl bg-[#0e1015] border border-emerald-500/25 font-mono text-[10px] text-emerald-300 break-all max-h-20 overflow-y-auto flex items-start justify-between gap-2">
                    <span className="min-w-0 flex-1">
                      {showRoomCode
                        ? p2pStatus.roomCode
                        : 'vmm-p2p:••••••••••••••••••••••••••••••••'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowRoomCode((v) => !v)}
                      title={showRoomCode ? 'Hide room code' : 'Reveal room code'}
                      aria-label={showRoomCode ? 'Hide room code' : 'Reveal room code'}
                      className="p-1 rounded hover:bg-white/[0.08] text-zinc-400 hover:text-zinc-200 shrink-0 cursor-pointer"
                    >
                      {showRoomCode ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  {serverConfig.password && (
                    <label className="flex items-center gap-2 text-[11px] text-zinc-400 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={includePasswordInInvite}
                        onChange={(e) => setIncludePasswordInInvite(e.target.checked)}
                        className="accent-amber-500"
                      />
                      <span>Include server password when copying full invite</span>
                    </label>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => copyText('room-code', p2pStatus.roomCode!)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-zinc-200 font-medium cursor-pointer"
                    >
                      {copiedKey === 'room-code' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedKey === 'room-code' ? 'Copied!' : 'Copy Room Code'}</span>
                    </button>
                    <button
                      onClick={handleCopyFullInvite}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 font-medium cursor-pointer"
                    >
                      <span>
                        {copiedKey === 'full-invite' ? 'Copied Invite!' : 'Copy Full Invite'}
                      </span>
                    </button>
                    <button
                      onClick={handleStopP2p}
                      disabled={busyP2p}
                      className="ml-auto flex items-center gap-1 px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 font-medium cursor-pointer"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      <span>Close Room</span>
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  onClick={handleStartP2pHost}
                  disabled={busyP2p}
                  className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-zinc-950 font-semibold cursor-pointer"
                >
                  {busyP2p ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Lock className="w-3.5 h-3.5" />
                  )}
                  <span>{busyP2p ? 'Creating Room...' : 'Start P2P Room'}</span>
                </button>
              )}
            </div>

            {/* Join / Smart Invite Sync */}
            <div className="p-5 rounded-2xl bg-[#141720] border border-white/[0.06] space-y-3.5 text-xs">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Play className="w-4 h-4 text-amber-400" />
                  <h3 className="text-sm font-semibold text-zinc-100">
                    Join a Friend&apos;s P2P Room
                  </h3>
                </div>
                {p2pStatus.active && p2pStatus.mode === 'client' && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 text-[11px] font-medium">
                    Connected ({p2pStatus.localAddress})
                  </span>
                )}
              </div>

              <p className="text-zinc-400 leading-relaxed">
                Paste a <span className="font-mono text-zinc-200">vmm-p2p:...</span> Room Code or a friend&apos;s{' '}
                <span className="text-zinc-200 font-medium">Full Invite</span> (room + modpack code) to auto-sync mods and connect in one step.
              </p>

              {p2pStatus.active && p2pStatus.mode === 'client' ? (
                <div className="flex items-center gap-2 pt-1">
                  <button
                    onClick={() =>
                      p2pStatus.localAddress && api.joinServer(p2pStatus.localAddress)
                    }
                    className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Launch Vintage Story</span>
                  </button>
                  <button
                    onClick={handleStopP2p}
                    disabled={busyP2p}
                    className="px-3 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-300 font-medium cursor-pointer"
                  >
                    Disconnect
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  <form onSubmit={handleJoinP2pRoom} className="space-y-2.5">
                    <textarea
                      rows={2}
                      value={joinInput}
                      onChange={(e) => setJoinInput(e.target.value)}
                      placeholder="Paste vmm-p2p:... Room Code or Full Invite..."
                      className="w-full bg-[#0e1015] border border-white/[0.08] rounded-lg px-3 py-2 font-mono text-[11px] text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500/40 resize-none"
                    />
                    {!parsedInvite.modpackCode && (
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={!joinInput.trim() || busyP2p}
                          className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-semibold cursor-pointer"
                        >
                          {busyP2p ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Play className="w-3.5 h-3.5 fill-current" />
                          )}
                          <span>{busyP2p ? 'Connecting...' : 'Connect & Play'}</span>
                        </button>
                      </div>
                    )}
                  </form>

                  {parsedInvite.modpackCode && (
                    <div className="p-3.5 rounded-xl bg-[#161922] border border-amber-500/30 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-amber-300">
                          Smart Invite Detected
                        </span>
                        {parsedInvite.roomCode && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                            Room + Modpack
                          </span>
                        )}
                      </div>

                      {loadingInvitePreview ? (
                        <div className="flex items-center gap-2 text-zinc-400 py-1">
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                          <span>Checking host modpack against your local mods...</span>
                        </div>
                      ) : invitePreviewError ? (
                        <div className="text-rose-300 text-[11px]">{invitePreviewError}</div>
                      ) : (
                        invitePreview &&
                        inviteSyncCounts && (
                          <div className="space-y-2.5">
                            <div className="text-[11px] text-zinc-300">
                              Pack:{' '}
                              <span className="font-semibold text-zinc-100">
                                {invitePreview.manifest.name}
                              </span>{' '}
                              → syncs into{' '}
                              <span className="font-mono text-amber-300">
                                {invitePreview.manifest.name} (Co-op)
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-[11px]">
                              <span className="px-2 py-0.5 rounded bg-emerald-500/12 text-emerald-300">
                                {inviteSyncCounts.installed} ready
                              </span>
                              {inviteSyncCounts.downloadable > 0 && (
                                <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300">
                                  {inviteSyncCounts.downloadable} to download
                                </span>
                              )}
                              {inviteSyncCounts.missing > 0 && (
                                <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300">
                                  {inviteSyncCounts.missing} unavailable
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 pt-0.5">
                              <button
                                type="button"
                                disabled={
                                  !parsedInvite.roomCode ||
                                  syncingInviteAndJoining ||
                                  busyP2p ||
                                  gameStatus.running
                                }
                                onClick={handleSyncInviteAndConnect}
                                title={
                                  gameStatus.running
                                    ? 'Close Vintage Story before syncing mods'
                                    : 'Sync mods into Co-op profile and connect'
                                }
                                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-zinc-950 font-semibold cursor-pointer"
                              >
                                {syncingInviteAndJoining ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <RefreshCw className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {syncingInviteAndJoining
                                    ? 'Syncing & Connecting...'
                                    : 'Sync Mods & Connect'}
                                </span>
                              </button>

                              <button
                                type="button"
                                disabled={!parsedInvite.roomCode || busyP2p || syncingInviteAndJoining}
                                onClick={() => void handleJoinP2pRoom()}
                                className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-zinc-200 font-medium cursor-pointer disabled:opacity-45"
                              >
                                Connect Only
                              </button>
                            </div>
                          </div>
                        )
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Open to LAN Guide */}
          <div className="p-5 rounded-2xl bg-[#141720] border border-white/[0.06] space-y-3 text-xs">
            <div className="flex items-center gap-2">
              <Wifi className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-zinc-100">
                Hosting via In-Game &ldquo;Open to LAN&rdquo;
              </h3>
            </div>
            <p className="text-zinc-400 leading-relaxed">
              1. Launch Vintage Story normally and load your singleplayer world.
              <br />
              2. Press <span className="text-zinc-200 font-medium">Esc → Open to LAN</span>.
              <br />
              3. Click <span className="text-emerald-300 font-medium">Start P2P Room</span> above and send the Room Code or Full Invite to your friends.
            </p>
          </div>
        </div>
      )}

      {/* TAB 3: DEDICATED SERVER */}
      {subTab === 'dedicated' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
            {/* Server Settings */}
            <div className="lg:col-span-2 p-5 rounded-2xl bg-[#141720] border border-white/[0.06] space-y-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Server className="w-4 h-4 text-amber-400" />
                  <h3 className="text-sm font-semibold text-zinc-100">Server Settings</h3>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void api.openServerFolder().catch((e) => onError(String(e)))}
                    title="Open server data folder (VMM_Server)"
                    className="p-1.5 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-zinc-300 cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleRawMode}
                    disabled={loadingRaw}
                    className="px-2 py-1 rounded-md bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[11px] text-zinc-300 cursor-pointer disabled:opacity-50"
                  >
                    {loadingRaw ? 'Loading...' : rawMode ? 'Form View' : 'Edit Raw JSON'}
                  </button>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                      serverStatus.running
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-white/[0.06] text-zinc-400'
                    }`}
                  >
                    {serverStatus.running ? `PID ${serverStatus.pid}` : 'Stopped'}
                  </span>
                </div>
              </div>

              {rawMode ? (
                <div className="space-y-2">
                  <div className="text-[11px] text-zinc-400">
                    Editing <code className="text-zinc-300">serverconfig.json</code> directly
                  </div>
                  <textarea
                    value={rawConfigText}
                    onChange={(e) => setRawConfigText(e.target.value)}
                    spellCheck={false}
                    rows={12}
                    className="w-full bg-[#0b0d12] border border-white/[0.08] rounded-lg p-3 font-mono text-[11px] text-zinc-200 focus:outline-none focus:border-amber-500/40 resize-y"
                  />
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="block text-zinc-400 mb-1">Server Name</label>
                    <input
                      type="text"
                      value={serverConfig.serverName}
                      onChange={(e) =>
                        setServerConfig((c) => ({ ...c, serverName: e.target.value }))
                      }
                      className="w-full bg-[#0e1015] border border-white/[0.08] rounded-lg px-3 py-2 text-zinc-200 focus:outline-none focus:border-amber-500/40"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-zinc-400 mb-1">Local Port</label>
                      <input
                        type="number"
                        min={1}
                        max={65535}
                        value={serverConfig.port || ''}
                        onChange={(e) =>
                          setServerConfig((c) => ({
                            ...c,
                            port: e.target.value === '' ? 0 : Number(e.target.value),
                          }))
                        }
                        onBlur={() =>
                          setServerConfig((c) => ({
                            ...c,
                            port: c.port > 0 ? c.port : 42420,
                          }))
                        }
                        className="w-full bg-[#0e1015] border border-white/[0.08] rounded-lg px-3 py-2 text-zinc-200 focus:outline-none focus:border-amber-500/40"
                      />
                    </div>
                    <div>
                      <label className="block text-zinc-400 mb-1">Max Players</label>
                      <input
                        type="number"
                        min={1}
                        max={256}
                        value={serverConfig.maxClients || ''}
                        onChange={(e) =>
                          setServerConfig((c) => ({
                            ...c,
                            maxClients: e.target.value === '' ? 0 : Number(e.target.value),
                          }))
                        }
                        onBlur={() =>
                          setServerConfig((c) => ({
                            ...c,
                            maxClients: c.maxClients > 0 ? c.maxClients : 16,
                          }))
                        }
                        className="w-full bg-[#0e1015] border border-white/[0.08] rounded-lg px-3 py-2 text-zinc-200 focus:outline-none focus:border-amber-500/40"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-zinc-400 mb-1">Password (optional)</label>
                    <div className="relative flex items-center">
                      <input
                        type={showServerPassword ? 'text' : 'password'}
                        value={serverConfig.password}
                        onChange={(e) =>
                          setServerConfig((c) => ({ ...c, password: e.target.value }))
                        }
                        placeholder="Leave blank for open"
                        className="w-full bg-[#0e1015] border border-white/[0.08] rounded-lg pl-3 pr-9 py-2 text-zinc-200 focus:outline-none focus:border-amber-500/40"
                      />
                      <button
                        type="button"
                        onClick={() => setShowServerPassword((v) => !v)}
                        title={showServerPassword ? 'Hide password' : 'Show password'}
                        aria-label={showServerPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2 p-1 rounded text-zinc-500 hover:text-zinc-200 cursor-pointer"
                      >
                        {showServerPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 items-center">
                    <div>
                      <label className="block text-zinc-400 mb-1">Whitelist Mode</label>
                      <select
                        value={serverConfig.whitelistMode}
                        onChange={(e) =>
                          setServerConfig((c) => ({
                            ...c,
                            whitelistMode: Number(e.target.value),
                          }))
                        }
                        className="w-full bg-[#0e1015] border border-white/[0.08] rounded-lg px-3 py-2 text-zinc-200 focus:outline-none focus:border-amber-500/40"
                      >
                        <option value={0}>Off (Open)</option>
                        <option value={1}>On (Whitelist Only)</option>
                        <option value={2}>Default</option>
                      </select>
                    </div>

                    <label className="flex items-center gap-2 text-zinc-300 cursor-pointer pt-5">
                      <input
                        type="checkbox"
                        checked={serverConfig.allowPvp}
                        onChange={(e) =>
                          setServerConfig((c) => ({ ...c, allowPvp: e.target.checked }))
                        }
                        className="accent-amber-500"
                      />
                      <span>Allow PvP</span>
                    </label>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2 pt-2">
                <button
                  onClick={handleSaveConfig}
                  disabled={savingConfig}
                  className="px-3 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-zinc-200 font-medium cursor-pointer"
                >
                  {savingConfig ? 'Saving...' : configSaved ? 'Saved ✓' : 'Save Config'}
                </button>
                {serverStatus.running ? (
                  <>
                    <button
                      onClick={handleRestartServer}
                      disabled={busyServer}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 font-medium cursor-pointer disabled:opacity-50"
                    >
                      <RotateCw className={`w-3.5 h-3.5 ${busyServer ? 'animate-spin' : ''}`} />
                      <span>Restart</span>
                    </button>
                    <button
                      onClick={handleStopServer}
                      disabled={busyServer}
                      className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 text-rose-300 font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>Stop</span>
                    </button>
                  </>
                ) : (
                  <button
                    onClick={handleStartServer}
                    disabled={busyServer}
                    className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {busyServer ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-current" />
                    )}
                    <span>Start Dedicated Server</span>
                  </button>
                )}
              </div>
            </div>

            {/* Server Console & Admin Tools */}
            <div className="lg:col-span-3 p-5 rounded-2xl bg-[#141720] border border-white/[0.06] flex flex-col gap-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-amber-400" />
                  <h3 className="text-sm font-semibold text-zinc-100">
                    Server Console &amp; Admin
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium ${
                      serverStatus.running
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-white/[0.05] text-zinc-400'
                    }`}
                  >
                    <Users className="w-3 h-3" />
                    <span>
                      {onlinePlayers.length} online
                    </span>
                  </span>
                </div>
              </div>

              {onlinePlayers.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-zinc-500">Players:</span>
                  {onlinePlayers.map((player) => (
                    <button
                      key={player}
                      type="button"
                      onClick={() => setPlayerTarget(player)}
                      title={`Select ${player} for Op / Whitelist / Kick`}
                      className="px-2 py-0.5 rounded-full bg-white/[0.06] hover:bg-amber-500/15 hover:text-amber-300 text-[11px] font-mono text-zinc-200 cursor-pointer"
                    >
                      {player}
                    </button>
                  ))}
                </div>
              )}

              {/* Quick Admin Bar */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={!serverStatus.running}
                  onClick={() => void sendAdminCmd('/autosave')}
                  className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.07] text-[11px] text-zinc-200 cursor-pointer disabled:opacity-40"
                >
                  Save World
                </button>
                <button
                  type="button"
                  disabled={!serverStatus.running}
                  onClick={() => void sendAdminCmd('/list clients')}
                  className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.07] text-[11px] text-zinc-200 cursor-pointer disabled:opacity-40"
                >
                  List Players
                </button>
                <button
                  type="button"
                  disabled={!serverStatus.running}
                  onClick={() => void sendAdminCmd('/time set day')}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.07] text-[11px] text-zinc-200 cursor-pointer disabled:opacity-40"
                >
                  <Sun className="w-3 h-3 text-amber-400" />
                  <span>Set Day</span>
                </button>

                <div className="flex items-center gap-1 ml-auto">
                  <input
                    type="text"
                    value={playerTarget}
                    onChange={(e) => setPlayerTarget(e.target.value)}
                    disabled={!serverStatus.running}
                    placeholder="Player name..."
                    className="w-28 bg-[#0e1015] border border-white/[0.08] rounded-lg px-2 py-1 text-[11px] text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/40 disabled:opacity-40"
                  />
                  <button
                    type="button"
                    disabled={!serverStatus.running || !playerTarget.trim()}
                    onClick={() => void sendAdminCmd(`/op ${playerTarget.trim()}`)}
                    className="px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.07] text-[11px] text-zinc-200 cursor-pointer disabled:opacity-40"
                  >
                    Op
                  </button>
                  <button
                    type="button"
                    disabled={!serverStatus.running || !playerTarget.trim()}
                    onClick={() => void sendAdminCmd(`/whitelist add ${playerTarget.trim()}`)}
                    className="flex items-center gap-1 px-2 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.07] text-[11px] text-zinc-200 cursor-pointer disabled:opacity-40"
                  >
                    <UserPlus className="w-3 h-3" />
                    <span>Whitelist</span>
                  </button>
                  <button
                    type="button"
                    disabled={!serverStatus.running || !playerTarget.trim()}
                    onClick={() => void sendAdminCmd(`/kick ${playerTarget.trim()}`)}
                    className="px-2 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/25 text-[11px] text-rose-300 cursor-pointer disabled:opacity-40"
                  >
                    Kick
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-[220px] max-h-[280px] overflow-y-auto rounded-xl bg-[#0b0d12] border border-white/[0.05] p-3 font-mono text-[11px] space-y-1">
                {logs.length === 0 ? (
                  <div className="text-zinc-600">
                    Server output will appear here once started...
                  </div>
                ) : (
                  logs.map((entry, idx) => (
                    <div
                      key={idx}
                      className={entry.isError ? 'text-rose-300' : 'text-zinc-300'}
                    >
                      {entry.line}
                    </div>
                  ))
                )}
                <div ref={logEndRef} />
              </div>

              <form onSubmit={handleSendCommand} className="flex gap-2">
                <input
                  type="text"
                  value={commandInput}
                  onChange={(e) => setCommandInput(e.target.value)}
                  disabled={!serverStatus.running}
                  placeholder={
                    serverStatus.running
                      ? 'Send command (e.g. /op PlayerName, /time set day)...'
                      : 'Start server to send commands'
                  }
                  className="flex-1 bg-[#0e1015] border border-white/[0.08] rounded-lg px-3 py-2 text-xs font-mono text-zinc-200 placeholder:text-zinc-600 focus:outline-none focus:border-amber-500/40 disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={!serverStatus.running || !commandInput.trim()}
                  className="px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] disabled:opacity-40 text-zinc-200 text-xs cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            </div>
          </div>

          {/* Server Mod Audit & External Bundle Exporter */}
          <div className="p-5 rounded-2xl bg-[#141720] border border-white/[0.06] space-y-4 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-zinc-100">
                  Server Mod Audit &amp; External Bundle Exporter
                </h3>
                <p className="text-zinc-400 mt-0.5">
                  Export server-compatible mods from{' '}
                  <span className="text-amber-300 font-medium">
                    {activeProfile?.name ?? 'Default'}
                  </span>{' '}
                  for hosted or standalone servers (automatically excludes client-only mods).
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="px-2.5 py-1 rounded-lg bg-emerald-500/12 border border-emerald-500/25 text-emerald-300 font-medium">
                  {modAudit.universal.length} Universal
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-sky-500/12 border border-sky-500/25 text-sky-300 font-medium">
                  {modAudit.serverOnly.length} Server-only
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/[0.08] text-zinc-300 font-medium">
                  {modAudit.clientOnly.length} Client-only (skipped)
                </span>
              </div>
            </div>

            {modAudit.clientOnly.length > 0 && (
              <div className="rounded-xl bg-[#161922] border border-white/[0.06] p-3 space-y-2">
                <button
                  type="button"
                  onClick={() => setShowSkippedClientMods((v) => !v)}
                  className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-300 hover:text-amber-300 cursor-pointer"
                >
                  {showSkippedClientMods ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                  <span>
                    {modAudit.clientOnly.length} client-only mod
                    {modAudit.clientOnly.length === 1 ? '' : 's'} will be excluded from server bundles
                  </span>
                </button>
                {showSkippedClientMods && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {modAudit.clientOnly.map((m) => (
                      <span
                        key={m.modid}
                        className="px-2 py-0.5 rounded bg-[#0e1015] border border-white/[0.06] text-[11px] text-zinc-400"
                      >
                        {m.name} <span className="font-mono text-zinc-500">v{m.version}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="flex items-center gap-2 text-zinc-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeBundleConfigs}
                  onChange={(e) => setIncludeBundleConfigs(e.target.checked)}
                  className="accent-amber-500"
                />
                <span>Include ModConfig/ files &amp; server-modlist.txt</span>
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!activeProfile || exportingBundle}
                  onClick={handleExportServerFolder}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] disabled:opacity-50 text-zinc-200 font-medium cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                  <span>Export to Server Folder</span>
                </button>
                <button
                  type="button"
                  disabled={!activeProfile || exportingBundle}
                  onClick={handleExportServerZip}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-semibold cursor-pointer"
                >
                  {exportingBundle ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileArchive className="w-3.5 h-3.5" />
                  )}
                  <span>Export Server Bundle (.zip)</span>
                </button>
              </div>
            </div>

            {bundleResult && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-start justify-between gap-3 text-emerald-300">
                <div className="flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold">
                      Exported {bundleResult.includedMods.length} server mod
                      {bundleResult.includedMods.length === 1 ? '' : 's'}
                      {bundleResult.includedConfigs > 0
                        ? ` + ${bundleResult.includedConfigs} configs`
                        : ''}{' '}
                      ({formatSnapshotBytes(bundleResult.totalBytes)})
                    </div>
                    <div className="text-[11px] opacity-90 mt-0.5 font-mono break-all">
                      {bundleResult.destPath}
                      {bundleResult.skippedClientMods.length > 0
                        ? ` • Skipped ${bundleResult.skippedClientMods.length} client-only mod(s)`
                        : ''}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setBundleResult(null)}
                  className="p-1 rounded hover:bg-emerald-500/20 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
