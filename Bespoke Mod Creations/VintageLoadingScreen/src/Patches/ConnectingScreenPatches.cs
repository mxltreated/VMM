using System;
using System.Reflection;
using System.Runtime.CompilerServices;
using HarmonyLib;
using VintageLoadingScreen.Config;
using VintageLoadingScreen.Loading;
using VintageLoadingScreen.Rendering;
using VintageLoadingScreen.Tips;
using Vintagestory.API.Client;

namespace VintageLoadingScreen.Patches;

internal sealed class OverlaySession : IDisposable
{
    public LoadingStageTracker Tracker { get; } = new();
    public TipsManager Tips { get; }
    public LoadingScreenRenderer Renderer { get; }

    public OverlaySession(LoadingScreenConfig config, string? modSourceDir)
    {
        Tips = new TipsManager(config, modSourceDir);
        Renderer = new LoadingScreenRenderer(config);
    }

    public void Dispose() => Renderer.Dispose();
}

/// <summary>
/// Harmony patches on GuiScreenConnectingToServer and GuiScreen to render the custom loading screen
/// and handle interactive controls (Cancel, Show/Hide Logs, Next Tip).
/// </summary>
internal static class ConnectingScreenPatches
{
    private static readonly ConditionalWeakTable<object, OverlaySession> Sessions = new();
    private static readonly Type? TConnectingScreen = AccessTools.TypeByName("Vintagestory.Client.GuiScreenConnectingToServer");
    private static readonly MethodInfo? MCancel = TConnectingScreen != null ? AccessTools.Method(TConnectingScreen, "onCancel") : null;

    private static LoadingScreenConfig _config = new();
    private static string? _modSourceDir;
    private static bool _configLoaded;
    private static bool _patched;
    private static readonly object PatchLock = new();

    /// <summary>
    /// Installs Harmony patches early (from StartupHook) before GamePaths is initialized.
    /// Config is loaded lazily on first UI render/input once the game has parsed --dataPath.
    /// </summary>
    public static void ApplyEarly()
    {
        var envSource = Environment.GetEnvironmentVariable("VLS_MOD_SOURCE_PATH");
        if (!string.IsNullOrWhiteSpace(envSource))
        {
            _modSourceDir = envSource;
        }

        ApplyPatchesInternal();
    }

    public static void Apply(LoadingScreenConfig config, string? modSourceDir)
    {
        _config = config;
        _configLoaded = true;
        if (!string.IsNullOrWhiteSpace(modSourceDir))
        {
            _modSourceDir = modSourceDir;
        }

        if (!_config.Enabled) return;
        ApplyPatchesInternal();
    }

    private static void EnsureConfigLoaded()
    {
        if (_configLoaded) return;
        lock (PatchLock)
        {
            if (_configLoaded) return;
            _config = LoadingScreenConfig.LoadOrCreate(null);
            _configLoaded = true;
        }
    }

    private static void ApplyPatchesInternal()
    {
        if (TConnectingScreen == null) return;

        lock (PatchLock)
        {
            if (_patched) return;
            _patched = true;

            var harmony = new Harmony("com.bespokemodcreations.vintageloadingscreen");

            var renderMethod = AccessTools.Method(TConnectingScreen, "RenderToDefaultFramebuffer");
            var disposeMethod = AccessTools.Method(TConnectingScreen, "Dispose");
            var mouseDownMethod = AccessTools.Method(typeof(GuiScreen), "OnMouseDown");
            var mouseMoveMethod = AccessTools.Method(typeof(GuiScreen), "OnMouseMove");
            var keyDownMethod = AccessTools.Method(typeof(GuiScreen), "OnKeyDown");

            if (renderMethod != null)
                harmony.Patch(renderMethod, postfix: new HarmonyMethod(typeof(ConnectingScreenPatches), nameof(RenderPostfix)));

            if (disposeMethod != null)
                harmony.Patch(disposeMethod, prefix: new HarmonyMethod(typeof(ConnectingScreenPatches), nameof(DisposePrefix)));

            if (mouseDownMethod != null)
                harmony.Patch(mouseDownMethod, prefix: new HarmonyMethod(typeof(ConnectingScreenPatches), nameof(OnMouseDownPrefix)));

            if (mouseMoveMethod != null)
                harmony.Patch(mouseMoveMethod, prefix: new HarmonyMethod(typeof(ConnectingScreenPatches), nameof(OnMouseMovePrefix)));

            if (keyDownMethod != null)
                harmony.Patch(keyDownMethod, prefix: new HarmonyMethod(typeof(ConnectingScreenPatches), nameof(OnKeyDownPrefix)));
        }
    }

    private static bool IsConnectingScreen(object? instance) =>
        instance != null && TConnectingScreen != null && TConnectingScreen.IsInstanceOfType(instance);

    private static OverlaySession GetOrCreateSession(object screen)
    {
        if (!Sessions.TryGetValue(screen, out var session))
        {
            session = new OverlaySession(_config, _modSourceDir);
            Sessions.Add(screen, session);
        }
        return session;
    }

    private static void RenderPostfix(GuiScreen __instance, float dt)
    {
        EnsureConfigLoaded();
        if (!_config.Enabled) return;

        var session = GetOrCreateSession(__instance);
        var snapshot = session.Tracker.Update(__instance, dt);
        session.Tips.Update(dt, _config.TipIntervalSeconds);
        session.Renderer.Render(__instance, snapshot, session.Tips, dt);
    }

    private static void DisposePrefix(object __instance)
    {
        if (Sessions.TryGetValue(__instance, out var session))
        {
            session.Dispose();
            Sessions.Remove(__instance);
        }
    }

    private static bool OnMouseMovePrefix(GuiScreen __instance, MouseEvent e)
    {
        if (!IsConnectingScreen(__instance)) return true;
        EnsureConfigLoaded();
        if (!_config.Enabled) return true;
        var session = GetOrCreateSession(__instance);
        session.Renderer.MouseX = e.X;
        session.Renderer.MouseY = e.Y;
        return session.Renderer.ShowVanillaLogs;
    }

    private static bool OnMouseDownPrefix(GuiScreen __instance, MouseEvent e)
    {
        if (!IsConnectingScreen(__instance)) return true;
        EnsureConfigLoaded();
        if (!_config.Enabled) return true;
        var session = GetOrCreateSession(__instance);

        if (session.Renderer.LogsButtonRect.Contains(e.X, e.Y))
        {
            session.Renderer.ShowVanillaLogs = !session.Renderer.ShowVanillaLogs;
            e.Handled = true;
            return false;
        }

        if (session.Renderer.ShowVanillaLogs)
        {
            return true;
        }

        if (session.Renderer.CancelButtonRect.Contains(e.X, e.Y))
        {
            MCancel?.Invoke(__instance, null);
            e.Handled = true;
            return false;
        }

        if (session.Renderer.NextTipButtonRect.Contains(e.X, e.Y))
        {
            session.Tips.NextTip();
            e.Handled = true;
            return false;
        }

        return false;
    }

    private static bool OnKeyDownPrefix(GuiScreen __instance, KeyEvent e)
    {
        if (!IsConnectingScreen(__instance)) return true;
        EnsureConfigLoaded();
        if (!_config.Enabled) return true;
        var session = GetOrCreateSession(__instance);

        if (e.KeyCode == (int)GlKeys.Escape)
        {
            MCancel?.Invoke(__instance, null);
            e.Handled = true;
            return false;
        }

        if (e.KeyCode == (int)GlKeys.Space || e.KeyCode == (int)GlKeys.Right)
        {
            session.Tips.NextTip();
            e.Handled = true;
            return false;
        }

        if (e.KeyCode == (int)GlKeys.L)
        {
            session.Renderer.ShowVanillaLogs = !session.Renderer.ShowVanillaLogs;
            e.Handled = true;
            return false;
        }

        return session.Renderer.ShowVanillaLogs;
    }
}
