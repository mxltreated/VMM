using System;
using System.Runtime.InteropServices;
using OpenTK.Windowing.Desktop;
using OpenTK.Windowing.GraphicsLibraryFramework;
using GlfwMonitor = OpenTK.Windowing.GraphicsLibraryFramework.Monitor;

namespace TrueBorderless.Windowing;

internal readonly record struct MonitorRect(int X, int Y, int Width, int Height);

/// <summary>
/// Resolves full monitor bounds (including taskbar area) for the monitor hosting the game window
/// and refreshes Win32 window frame placement cleanly.
/// </summary>
internal static class NativeMonitorHelper
{
    private const uint MonitorDefaultToNearest = 2;
    private const uint SwpNoZOrder = 0x0004;
    private const uint SwpNoActivate = 0x0010;
    private const uint SwpFrameChanged = 0x0020;
    private const uint SwpShowWindow = 0x0040;

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT
    {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct MONITORINFO
    {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    [DllImport("user32.dll")]
    private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFO lpmi);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetWindowPos(
        IntPtr hWnd,
        IntPtr hWndInsertAfter,
        int x,
        int y,
        int cx,
        int cy,
        uint uFlags);

    public static unsafe bool TryGetMonitorRect(NativeWindow window, out MonitorRect rect)
    {
        var windowPtr = window.WindowPtr;

        if (windowPtr != null)
        {
            var exclusiveMonitor = GLFW.GetWindowMonitor(windowPtr);
            if (exclusiveMonitor != null && TryGetGlfwMonitorRect(exclusiveMonitor, out rect))
            {
                return true;
            }

            if (OperatingSystem.IsWindows())
            {
                var hwnd = GLFW.GetWin32Window(windowPtr);
                if (hwnd != IntPtr.Zero && TryGetWin32MonitorRect(hwnd, out rect))
                {
                    return true;
                }
            }
        }

        try
        {
            var monitorInfo = Monitors.GetMonitorFromWindow(window);
            if (monitorInfo != null && monitorInfo.ClientArea.Size.X > 0 && monitorInfo.ClientArea.Size.Y > 0)
            {
                rect = new MonitorRect(
                    monitorInfo.ClientArea.Min.X,
                    monitorInfo.ClientArea.Min.Y,
                    monitorInfo.ClientArea.Size.X,
                    monitorInfo.ClientArea.Size.Y);
                return true;
            }
        }
        catch
        {
            // Fall through to primary GLFW monitor lookup
        }

        var primary = GLFW.GetPrimaryMonitor();
        if (primary != null && TryGetGlfwMonitorRect(primary, out rect))
        {
            return true;
        }

        rect = default;
        return false;
    }

    public static unsafe void ApplyWin32FrameRefresh(NativeWindow window, MonitorRect rect)
    {
        if (!OperatingSystem.IsWindows()) return;

        var windowPtr = window.WindowPtr;
        if (windowPtr == null) return;

        var hwnd = GLFW.GetWin32Window(windowPtr);
        if (hwnd == IntPtr.Zero) return;

        SetWindowPos(
            hwnd,
            IntPtr.Zero,
            rect.X,
            rect.Y,
            rect.Width,
            rect.Height,
            SwpNoZOrder | SwpNoActivate | SwpFrameChanged | SwpShowWindow);
    }

    private static unsafe bool TryGetGlfwMonitorRect(GlfwMonitor* monitor, out MonitorRect rect)
    {
        var videoMode = GLFW.GetVideoMode(monitor);
        if (videoMode == null || videoMode->Width <= 0 || videoMode->Height <= 0)
        {
            rect = default;
            return false;
        }

        GLFW.GetMonitorPos(monitor, out var mx, out var my);
        rect = new MonitorRect(mx, my, videoMode->Width, videoMode->Height);
        return true;
    }

    private static bool TryGetWin32MonitorRect(IntPtr hwnd, out MonitorRect rect)
    {
        var hMonitor = MonitorFromWindow(hwnd, MonitorDefaultToNearest);
        if (hMonitor != IntPtr.Zero)
        {
            var info = new MONITORINFO { cbSize = Marshal.SizeOf<MONITORINFO>() };
            if (GetMonitorInfoW(hMonitor, ref info))
            {
                var width = info.rcMonitor.Right - info.rcMonitor.Left;
                var height = info.rcMonitor.Bottom - info.rcMonitor.Top;
                if (width > 0 && height > 0)
                {
                    rect = new MonitorRect(info.rcMonitor.Left, info.rcMonitor.Top, width, height);
                    return true;
                }
            }
        }

        rect = default;
        return false;
    }
}
