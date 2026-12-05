using System;
using OpenTK.Mathematics;
using OpenTK.Windowing.Common;
using OpenTK.Windowing.GraphicsLibraryFramework;
using Vintagestory.API.Config;
using Vintagestory.Client;
using Vintagestory.Client.NoObf;

namespace TrueBorderless.Windowing;

/// <summary>
/// Manages entering, persisting, and cleanly exiting True Borderless Fullscreen (mode 4).
/// </summary>
internal static class BorderlessController
{
    public const int BorderlessFullscreenMode = 4;
    private const string LangKey = "windowmode-borderless-fullscreen";
    private const string FallbackLabel = "Borderless Fullscreen";

    private static Vector2i? _savedWindowedLocation;
    private static Vector2i? _savedWindowedSize;

    [ThreadStatic]
    internal static bool SuppressResizeSettingOverrides;

    public static bool IsBorderlessActive { get; private set; }

    public static string GetDropdownLabel()
    {
        try
        {
            var localized = Lang.GetIfExists(LangKey);
            if (!string.IsNullOrWhiteSpace(localized) && localized != LangKey)
            {
                return localized;
            }
        }
        catch
        {
            // Lang may not be populated for mod assets on main menu
        }

        return FallbackLabel;
    }

    public static unsafe bool EnterBorderlessFullscreen(bool isStartup = false)
    {
        if (ScreenManager.Platform is not ClientPlatformWindows cpw || cpw.window == null)
        {
            return false;
        }

        var window = cpw.window;

        // Query active monitor BEFORE leaving exclusive Fullscreen so multi-monitor stays on the right screen.
        if (!NativeMonitorHelper.TryGetMonitorRect(window, out var rect))
        {
            return false;
        }

        if (!isStartup && !IsBorderlessActive && window.WindowState == WindowState.Normal)
        {
            var currentSize = window.ClientSize;
            if (currentSize.X >= 600 && currentSize.Y >= 400)
            {
                _savedWindowedLocation = window.Location;
                _savedWindowedSize = currentSize;
            }
        }

        IsBorderlessActive = true;

        var windowPtr = window.WindowPtr;
        if (windowPtr != null)
        {
            GLFW.SetWindowAttrib(windowPtr, WindowAttribute.AutoIconify, false);
        }

        if (window.WindowState != WindowState.Normal)
        {
            window.WindowState = WindowState.Normal;
        }

        window.WindowBorder = WindowBorder.Hidden;

        if (windowPtr != null)
        {
            GLFW.SetWindowAttrib(windowPtr, WindowAttribute.Resizable, false);
            GLFW.SetWindowPos(windowPtr, rect.X, rect.Y);
            GLFW.SetWindowSize(windowPtr, rect.Width, rect.Height);
        }

        NativeMonitorHelper.ApplyWin32FrameRefresh(window, rect);

        ClientSettings.WindowBorder = (int)EnumWindowBorder.Hidden;
        ClientSettings.GameWindowMode = BorderlessFullscreenMode;

        if (isStartup && cpw.WindowSize != null)
        {
            var clientSize = window.ClientSize;
            if (clientSize.X > 0 && clientSize.Y > 0)
            {
                cpw.WindowSize.Width = clientSize.X;
                cpw.WindowSize.Height = clientSize.Y;
            }
        }

        cpw.Logger?.Notification(
            $"[TrueBorderless] Applied Borderless Fullscreen at ({rect.X}, {rect.Y}) {rect.Width}x{rect.Height}.");

        return true;
    }

    public static void MarkExited()
    {
        IsBorderlessActive = false;
    }

    public static unsafe void RestoreWindowedGeometry()
    {
        if (ScreenManager.Platform is not ClientPlatformWindows cpw || cpw.window == null)
        {
            return;
        }

        var window = cpw.window;
        var windowPtr = window.WindowPtr;
        if (windowPtr != null)
        {
            GLFW.SetWindowAttrib(windowPtr, WindowAttribute.Resizable, true);
        }

        NativeMonitorHelper.TryGetMonitorRect(window, out var monitorRect);
        var targetSize = ResolveWindowedTargetSize(monitorRect);
        window.ClientSize = targetSize;

        if (_savedWindowedLocation.HasValue)
        {
            window.Location = _savedWindowedLocation.Value;
        }
        else
        {
            try
            {
                window.CenterWindow();
            }
            catch
            {
                // Best-effort centering
            }
        }
    }

    private static Vector2i ResolveWindowedTargetSize(MonitorRect monitorRect)
    {
        if (_savedWindowedSize.HasValue && _savedWindowedSize.Value.X >= 600 && _savedWindowedSize.Value.Y >= 400)
        {
            return _savedWindowedSize.Value;
        }

        var savedW = ClientSettings.ScreenWidth;
        var savedH = ClientSettings.ScreenHeight;
        if (savedW >= 600 && savedH >= 400 &&
            (monitorRect.Width <= 0 || savedW < monitorRect.Width || savedH < monitorRect.Height))
        {
            return new Vector2i(savedW, savedH);
        }

        var fallbackW = monitorRect.Width > 0 ? Math.Clamp(1280, 600, Math.Max(600, monitorRect.Width - 80)) : 1280;
        var fallbackH = monitorRect.Height > 0 ? Math.Clamp(850, 400, Math.Max(400, monitorRect.Height - 80)) : 850;
        return new Vector2i(fallbackW, fallbackH);
    }
}
