using System;
using System.Reflection;
using System.Threading;
using HarmonyLib;
using OpenTK.Windowing.Common;
using TrueBorderless.Windowing;
using Vintagestory.API.Client;
using Vintagestory.Client.NoObf;

namespace TrueBorderless.Patches;

/// <summary>
/// Harmony patches that inject Borderless Fullscreen (mode 4) into the Window Mode dropdown,
/// apply full-monitor borderless sizing on selection and game startup, and prevent Window_Resize
/// from resetting GameWindowMode back to Windowed.
/// </summary>
internal static class WindowModePatches
{
    private const string HarmonyId = "vmm.trueborderless";
    private static int _patched;

    public static void ApplyEarly()
    {
        if (Interlocked.Exchange(ref _patched, 1) != 0) return;

        try
        {
            if (Harmony.HasAnyPatches(HarmonyId))
            {
                return;
            }

            var harmony = new Harmony(HarmonyId);

            PatchAddDropDown(harmony);
            PatchSetWindowMode(harmony);
            PatchPlatformStart(harmony);
            PatchWindowResize(harmony);
            PatchClientSettingsSetters(harmony);
            PatchOnWindowBorderChanged(harmony);
        }
        catch
        {
            Interlocked.Exchange(ref _patched, 0);
            throw;
        }
    }

    private static void PatchAddDropDown(Harmony harmony)
    {
        var target = AccessTools.Method(
            typeof(GuiComposerHelpers),
            nameof(GuiComposerHelpers.AddDropDown),
            new[]
            {
                typeof(GuiComposer),
                typeof(string[]),
                typeof(string[]),
                typeof(int),
                typeof(SelectionChangedDelegate),
                typeof(ElementBounds),
                typeof(string)
            });

        if (target == null)
        {
            throw new MissingMethodException(typeof(GuiComposerHelpers).FullName, nameof(GuiComposerHelpers.AddDropDown));
        }

        harmony.Patch(
            target,
            prefix: new HarmonyMethod(typeof(WindowModePatches), nameof(AddDropDownPrefix)));
    }

    private static void PatchSetWindowMode(Harmony harmony)
    {
        var target = AccessTools.Method(typeof(GuiCompositeSettings), "SetWindowMode", new[] { typeof(int) });
        if (target == null)
        {
            throw new MissingMethodException(typeof(GuiCompositeSettings).FullName, "SetWindowMode");
        }

        harmony.Patch(
            target,
            prefix: new HarmonyMethod(typeof(WindowModePatches), nameof(SetWindowModePrefix)),
            postfix: new HarmonyMethod(typeof(WindowModePatches), nameof(SetWindowModePostfix)));
    }

    private static void PatchPlatformStart(Harmony harmony)
    {
        var target = AccessTools.Method(typeof(ClientPlatformWindows), nameof(ClientPlatformWindows.Start), Type.EmptyTypes);
        if (target == null)
        {
            throw new MissingMethodException(typeof(ClientPlatformWindows).FullName, nameof(ClientPlatformWindows.Start));
        }

        harmony.Patch(
            target,
            postfix: new HarmonyMethod(typeof(WindowModePatches), nameof(PlatformStartPostfix)));
    }

    private static void PatchWindowResize(Harmony harmony)
    {
        var target = AccessTools.Method(typeof(ClientPlatformWindows), "Window_Resize", Type.EmptyTypes);
        if (target == null)
        {
            throw new MissingMethodException(typeof(ClientPlatformWindows).FullName, "Window_Resize");
        }

        harmony.Patch(
            target,
            prefix: new HarmonyMethod(typeof(WindowModePatches), nameof(WindowResizePrefix)),
            finalizer: new HarmonyMethod(typeof(WindowModePatches), nameof(WindowResizeFinalizer)));
    }

    private static void PatchClientSettingsSetters(Harmony harmony)
    {
        var setGameWindowMode = AccessTools.PropertySetter(typeof(ClientSettings), nameof(ClientSettings.GameWindowMode));
        var setScreenWidth = AccessTools.PropertySetter(typeof(ClientSettings), nameof(ClientSettings.ScreenWidth));
        var setScreenHeight = AccessTools.PropertySetter(typeof(ClientSettings), nameof(ClientSettings.ScreenHeight));

        if (setGameWindowMode == null || setScreenWidth == null || setScreenHeight == null)
        {
            throw new MissingMethodException(typeof(ClientSettings).FullName, "Window settings property setter");
        }

        harmony.Patch(
            setGameWindowMode,
            prefix: new HarmonyMethod(typeof(WindowModePatches), nameof(SetGameWindowModePrefix)));

        var screenSizePrefix = new HarmonyMethod(typeof(WindowModePatches), nameof(SetScreenDimensionPrefix));
        harmony.Patch(setScreenWidth, prefix: screenSizePrefix);
        harmony.Patch(setScreenHeight, prefix: screenSizePrefix);
    }

    private static void PatchOnWindowBorderChanged(Harmony harmony)
    {
        var target = AccessTools.Method(
            typeof(GuiCompositeSettings),
            "OnWindowBorderChanged",
            new[] { typeof(string), typeof(bool) });

        if (target == null)
        {
            throw new MissingMethodException(typeof(GuiCompositeSettings).FullName, "OnWindowBorderChanged");
        }

        harmony.Patch(
            target,
            postfix: new HarmonyMethod(typeof(WindowModePatches), nameof(OnWindowBorderChangedPostfix)));
    }

    private static void AddDropDownPrefix(
        ref string[] values,
        ref string[] names,
        ref int selectedIndex,
        string key)
    {
        if (key != "windowModeSwitch" || values == null || names == null || values.Length != names.Length)
        {
            return;
        }

        if (!Array.Exists(values, v => v == "4"))
        {
            var newValues = new string[values.Length + 1];
            Array.Copy(values, newValues, values.Length);
            newValues[values.Length] = "4";
            values = newValues;

            var newNames = new string[names.Length + 1];
            Array.Copy(names, newNames, names.Length);
            newNames[names.Length] = BorderlessController.GetDropdownLabel();
            names = newNames;
        }

        if (ClientSettings.GameWindowMode == BorderlessController.BorderlessFullscreenMode)
        {
            var idx = Array.IndexOf(values, "4");
            if (idx >= 0)
            {
                selectedIndex = idx;
            }
        }
    }

    private static bool SetWindowModePrefix(int mode, out bool __state)
    {
        __state = BorderlessController.IsBorderlessActive
            || ClientSettings.GameWindowMode == BorderlessController.BorderlessFullscreenMode;

        if (mode == BorderlessController.BorderlessFullscreenMode)
        {
            BorderlessController.EnterBorderlessFullscreen();
            return false;
        }

        if (__state)
        {
            BorderlessController.MarkExited();
        }

        return true;
    }

    private static void SetWindowModePostfix(int mode, bool __state)
    {
        if (__state && mode == 0)
        {
            BorderlessController.RestoreWindowedGeometry();
        }
    }

    private static void PlatformStartPostfix()
    {
        if (ClientSettings.GameWindowMode == BorderlessController.BorderlessFullscreenMode)
        {
            BorderlessController.EnterBorderlessFullscreen(isStartup: true);
        }
    }

    private static void WindowResizePrefix(ClientPlatformWindows __instance, out bool __state)
    {
        var isBorderlessMode = BorderlessController.IsBorderlessActive
            || ClientSettings.GameWindowMode == BorderlessController.BorderlessFullscreenMode;

        if (isBorderlessMode && __instance?.window != null && __instance.window.WindowState == WindowState.Normal)
        {
            BorderlessController.SuppressResizeSettingOverrides = true;
            __state = true;
        }
        else
        {
            __state = false;
        }
    }

    private static void WindowResizeFinalizer(bool __state)
    {
        if (__state)
        {
            BorderlessController.SuppressResizeSettingOverrides = false;
        }
    }

    private static bool SetGameWindowModePrefix(int value)
    {
        if (BorderlessController.SuppressResizeSettingOverrides && value == 0)
        {
            return false;
        }

        return true;
    }

    private static bool SetScreenDimensionPrefix()
    {
        return !BorderlessController.SuppressResizeSettingOverrides;
    }

    private static void OnWindowBorderChangedPostfix()
    {
        var isBorderlessMode = BorderlessController.IsBorderlessActive
            || ClientSettings.GameWindowMode == BorderlessController.BorderlessFullscreenMode;

        if (isBorderlessMode && ClientSettings.WindowBorder != (int)EnumWindowBorder.Hidden)
        {
            BorderlessController.MarkExited();
            ClientSettings.GameWindowMode = 0;
        }
    }
}
