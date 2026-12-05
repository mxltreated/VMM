using System;
using System.Collections.Generic;
using System.Reflection;
using HarmonyLib;
using Vintagestory.Client;
using Vintagestory.Client.NoObf;

namespace VintageLoadingScreen.Loading;

public enum LoadingStage
{
    Connecting = 0,
    Synchronizing = 1,
    LoadingAssets = 2,
    CompilingShapes = 3,
    BuildingAtlas = 4,
    EnteringWorld = 5
}

public sealed record LoadingSnapshot(
    LoadingStage Stage,
    string StageTitle,
    string StageDetail,
    double SmoothedProgress,
    bool IsSingleplayer,
    string WorldOrServerName,
    string Subtitle,
    int ModCount,
    long BytesReceived,
    double ElapsedSeconds,
    string? ErrorMessage,
    int QueuePosition
);

/// <summary>
/// Tracks live loading progress from ClientMain and GuiScreenConnectingToServer without blocking or mutating game state.
/// </summary>
public sealed class LoadingStageTracker
{
    private static readonly Type? TConnectingScreen = AccessTools.TypeByName("Vintagestory.Client.GuiScreenConnectingToServer");
    private static readonly FieldInfo? FRunningGame = TConnectingScreen != null ? AccessTools.Field(TConnectingScreen, "runningGame") : null;
    private static readonly FieldInfo? FSingleplayer = TConnectingScreen != null ? AccessTools.Field(TConnectingScreen, "singleplayer") : null;
    private static readonly FieldInfo? FLines = TConnectingScreen != null ? AccessTools.Field(TConnectingScreen, "_lines") : null;

    private static readonly FieldInfo? FStartedConnecting = AccessTools.Field(typeof(ClientMain), "StartedConnecting");
    private static readonly FieldInfo? FServerReady = AccessTools.Field(typeof(ClientMain), "ServerReady");
    private static readonly FieldInfo? FAssetsReceived = AccessTools.Field(typeof(ClientMain), "AssetsReceived");
    private static readonly FieldInfo? FAssetLoadingOffThread = AccessTools.Field(typeof(ClientMain), "AssetLoadingOffThread");
    private static readonly FieldInfo? FDoneColorMaps = AccessTools.Field(typeof(ClientMain), "DoneColorMaps");
    private static readonly FieldInfo? FDoneShapes = AccessTools.Field(typeof(ClientMain), "DoneBlockAndItemShapeLoading");
    private static readonly FieldInfo? FBlocksLoaded = AccessTools.Field(typeof(ClientMain), "BlocksReceivedAndLoaded");
    private static readonly FieldInfo? FSpawned = AccessTools.Field(typeof(ClientMain), "Spawned");
    private static readonly FieldInfo? FClientPlayingFired = AccessTools.Field(typeof(ClientMain), "clientPlayingFired");
    private static readonly FieldInfo? FConnectdata = AccessTools.Field(typeof(ClientMain), "Connectdata");
    private static readonly FieldInfo? FServerInfo = AccessTools.Field(typeof(ClientMain), "ServerInfo");
    private static readonly FieldInfo? FServerName = AccessTools.Field(typeof(ServerInformation), "ServerName");
    private static readonly FieldInfo? FPlaystyle = AccessTools.Field(typeof(ServerInformation), "Playstyle");
    private static readonly FieldInfo? FSeed = AccessTools.Field(typeof(ServerInformation), "Seed");
    private static readonly FieldInfo? FServerMods = AccessTools.Field(typeof(ClientMain), "ServerMods");
    private static readonly FieldInfo? FNetworkProc = AccessTools.Field(typeof(ClientMain), "networkProc");
    private static readonly PropertyInfo? PTotalBytes = AccessTools.Property(typeof(SystemNetworkProcess), "TotalBytesReceivedAndReceiving");
    private static readonly FieldInfo? FVerifiedMods = AccessTools.Field(typeof(ScreenManager), "verifiedMods");

    private double _targetProgress = 0.04;
    private double _smoothedProgress = 0.02;
    private double _elapsedSeconds;

    public static readonly string[] StageLabels =
    {
        "Connecting",
        "World Data",
        "Mods & Assets",
        "Shapes & Colors",
        "Texture Atlas",
        "Entering World"
    };

    public LoadingSnapshot Update(GuiScreen screen, float dt)
    {
        _elapsedSeconds += Math.Clamp(dt, 0f, 0.25f);

        var game = FRunningGame?.GetValue(screen) as ClientMain;
        bool isSingleplayer = FSingleplayer?.GetValue(screen) is true;

        bool startedConnecting = GetBool(FStartedConnecting, game);
        bool serverReady = GetBool(FServerReady, game);
        bool assetsReceived = GetBool(FAssetsReceived, game);
        bool assetLoadingOffThread = GetBool(FAssetLoadingOffThread, game);
        bool doneColorMaps = GetBool(FDoneColorMaps, game);
        bool doneShapes = GetBool(FDoneShapes, game);
        bool blocksLoaded = GetBool(FBlocksLoaded, game);
        bool spawned = GetBool(FSpawned, game);
        bool clientPlaying = GetBool(FClientPlayingFired, game);

        var connectData = FConnectdata?.GetValue(game) as ServerConnectData;
        var serverInfo = FServerInfo?.GetValue(game) as ServerInformation;
        bool connected = connectData?.Connected ?? false;
        int queuePos = connectData?.PositionInQueue ?? 0;
        string? errorMsg = string.IsNullOrWhiteSpace(connectData?.ErrorMessage) ? null : connectData!.ErrorMessage;

        long bytesReceived = 0;
        if (game != null && FNetworkProc?.GetValue(game) is SystemNetworkProcess netProc && PTotalBytes != null)
        {
            if (PTotalBytes.GetValue(netProc) is int bytes)
                bytesReceived = Math.Max(0, bytes);
        }

        int modCount = 0;
        if (game != null && FServerMods?.GetValue(game) is System.Collections.ICollection serverMods && serverMods.Count > 0)
        {
            modCount = serverMods.Count;
        }
        else if (screen.ScreenManager != null && FVerifiedMods?.GetValue(screen.ScreenManager) is System.Collections.ICollection verified)
        {
            modCount = verified.Count;
        }

        string? srvName = serverInfo != null ? FServerName?.GetValue(serverInfo) as string : null;
        string? playstyle = serverInfo != null ? FPlaystyle?.GetValue(serverInfo) as string : null;
        int seed = serverInfo != null && FSeed?.GetValue(serverInfo) is int s ? s : 0;

        string worldOrServerName = !string.IsNullOrWhiteSpace(srvName)
            ? srvName
            : (!string.IsNullOrWhiteSpace(connectData?.Host)
                ? connectData!.Host
                : (isSingleplayer ? "Singleplayer World" : "Multiplayer Server"));

        var subtitleParts = new List<string>();
        if (!string.IsNullOrWhiteSpace(playstyle))
            subtitleParts.Add(playstyle);
        if (seed != 0)
            subtitleParts.Add($"Seed {seed}");
        if (!isSingleplayer && !string.IsNullOrWhiteSpace(connectData?.Host))
            subtitleParts.Add(connectData!.Port > 0 ? $"{connectData.Host}:{connectData.Port}" : connectData.Host);
        string subtitle = string.Join("  •  ", subtitleParts);

        // Determine active stage and target progress
        LoadingStage stage;
        string stageTitle;
        string stageDetail;
        double stageFloor;

        if (clientPlaying || spawned)
        {
            stage = LoadingStage.EnteringWorld;
            stageTitle = "Entering the World";
            stageDetail = "Spawning player and synchronizing nearby chunks...";
            stageFloor = 0.94;
        }
        else if (blocksLoaded)
        {
            stage = LoadingStage.EnteringWorld;
            stageTitle = "Preparing World Chunks";
            stageDetail = "Finalizing terrain mesh and lighting...";
            stageFloor = 0.84;
        }
        else if (doneShapes && doneColorMaps)
        {
            stage = LoadingStage.BuildingAtlas;
            stageTitle = "Building Block & Texture Atlas";
            stageDetail = "Stitching block, item, and entity textures...";
            stageFloor = 0.68;
        }
        else if (assetsReceived)
        {
            stage = LoadingStage.CompilingShapes;
            stageTitle = "Compiling Shapes & Color Maps";
            stageDetail = assetLoadingOffThread
                ? "Processing assets and tessellating shapes..."
                : "Finalizing block and item definitions...";
            stageFloor = 0.50;
        }
        else if (serverReady || connected)
        {
            stage = LoadingStage.LoadingAssets;
            stageTitle = "Loading Mods & Assets";
            stageDetail = bytesReceived > 0
                ? $"Receiving world data ({FormatBytes(bytesReceived)} received)..."
                : "Initializing client mods and game assets...";
            stageFloor = 0.30;
        }
        else if (startedConnecting)
        {
            stage = LoadingStage.Synchronizing;
            stageTitle = isSingleplayer ? "Launching Local Server" : "Connecting to Server";
            stageDetail = queuePos > 0
                ? $"Waiting in server queue (position #{queuePos})..."
                : (isSingleplayer ? "Starting integrated server and loading save..." : "Handshaking with remote server...");
            stageFloor = 0.14;
        }
        else
        {
            stage = LoadingStage.Connecting;
            stageTitle = isSingleplayer ? "Preparing Singleplayer" : "Initializing Connection";
            stageDetail = "Preparing client session...";
            stageFloor = 0.05;
        }

        // Subtle log-based detail if available
        if (errorMsg != null)
        {
            stageDetail = $"Connection issue: {errorMsg}";
        }
        else if (FLines?.GetValue(screen) is List<string> lines && lines.Count > 0)
        {
            var last = lines[^1]?.Trim();
            if (!string.IsNullOrEmpty(last) && last.Length < 96)
            {
                stageDetail = last;
            }
        }

        // Monotonic progress with gentle within-stage creep
        double nextCeiling = stage switch
        {
            LoadingStage.Connecting => 0.12,
            LoadingStage.Synchronizing => 0.28,
            LoadingStage.LoadingAssets => 0.48,
            LoadingStage.CompilingShapes => 0.66,
            LoadingStage.BuildingAtlas => 0.82,
            LoadingStage.EnteringWorld => 0.98,
            _ => 0.98
        };

        _targetProgress = Math.Max(_targetProgress, stageFloor);
        if (_targetProgress < nextCeiling)
        {
            _targetProgress = Math.Min(nextCeiling, _targetProgress + dt * 0.025);
        }

        double lerpRate = Math.Clamp(dt * 4.2, 0.0, 1.0);
        _smoothedProgress += (_targetProgress - _smoothedProgress) * lerpRate;
        _smoothedProgress = Math.Clamp(_smoothedProgress, 0.02, 0.99);

        return new LoadingSnapshot(
            stage,
            stageTitle,
            stageDetail,
            _smoothedProgress,
            isSingleplayer,
            worldOrServerName,
            subtitle,
            modCount,
            bytesReceived,
            _elapsedSeconds,
            errorMsg,
            queuePos
        );
    }

    private static bool GetBool(FieldInfo? field, object? target)
    {
        if (field == null || target == null) return false;
        return field.GetValue(target) is true;
    }

    public static string FormatBytes(long bytes)
    {
        if (bytes < 1024) return $"{bytes} B";
        if (bytes < 1024 * 1024) return $"{bytes / 1024.0:F0} KB";
        return $"{bytes / (1024.0 * 1024.0):F2} MB";
    }
}
