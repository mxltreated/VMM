using TrueBorderless.Config;
using TrueBorderless.Patches;
using TrueBorderless.Startup;
using TrueBorderless.Windowing;
using Vintagestory.API.Client;
using Vintagestory.API.Common;
using Vintagestory.API.Config;
using Vintagestory.Client.NoObf;

namespace TrueBorderless;

/// <summary>
/// Client-side ModSystem entry point for True Borderless Fullscreen.
/// Provides standalone StartPre fallback, opt-in Vintagestory.runtimeconfig.json startup hook registration,
/// and the .trueborderless client chat command.
/// </summary>
public sealed class TrueBorderlessModSystem : ModSystem
{
    public override bool ShouldLoad(EnumAppSide forSide) => forSide == EnumAppSide.Client;

    public override double ExecuteOrder() => 0.0;

    public override void StartPre(ICoreAPI api)
    {
        WindowModePatches.ApplyEarly();

        var dataPath = GamePaths.DataPath;
        var config = TrueBorderlessConfig.LoadOrCreate(dataPath);

        if (config.AutoInstallStartupHook && !RuntimeConfigHookInstaller.IsHookRegistered())
        {
            var result = RuntimeConfigHookInstaller.InstallHook(Mod?.SourcePath, dataPath);
            if (result.Success)
            {
                api.Logger.Notification($"[TrueBorderless] {result.Message}");
            }
            else
            {
                api.Logger.Warning($"[TrueBorderless] {result.Message}");
            }
        }

        if (api is ICoreClientAPI capi
            && ClientSettings.GameWindowMode == BorderlessController.BorderlessFullscreenMode
            && !BorderlessController.IsBorderlessActive)
        {
            capi.Event.EnqueueMainThreadTask(
                () => BorderlessController.EnterBorderlessFullscreen(),
                "trueborderless-apply");
        }

        api.Logger.Notification($"[TrueBorderless] Initialized (activation: {StartupHook.ActivationSource}).");
    }

    public override void StartClientSide(ICoreClientAPI api)
    {
        api.ChatCommands.Create("trueborderless")
            .WithDescription("Manage True Borderless Fullscreen status and opt-in Frame-1 startup hook")
            .HandleWith(_ => TextCommandResult.Success(BuildStatusMessage()))
            .BeginSubCommand("status")
                .WithDescription("Show current borderless state and startup hook registration")
                .HandleWith(_ => TextCommandResult.Success(BuildStatusMessage()))
            .EndSubCommand()
            .BeginSubCommand("install-hook")
                .WithDescription("Opt in to Frame-1 Borderless Fullscreen on standalone launches via Vintagestory.runtimeconfig.json")
                .HandleWith(_ => HandleInstallHook(api))
            .EndSubCommand()
            .BeginSubCommand("remove-hook")
                .WithDescription("Remove the Frame-1 startup hook from Vintagestory.runtimeconfig.json")
                .HandleWith(_ => HandleRemoveHook(api))
            .EndSubCommand();
    }

    private TextCommandResult HandleInstallHook(ICoreClientAPI api)
    {
        var dataPath = GamePaths.DataPath;
        var config = TrueBorderlessConfig.LoadOrCreate(dataPath);
        config.AutoInstallStartupHook = true;
        TrueBorderlessConfig.Save(dataPath, config);

        var result = RuntimeConfigHookInstaller.InstallHook(Mod?.SourcePath, dataPath);
        if (!result.Success)
        {
            api.Logger.Warning($"[TrueBorderless] {result.Message}");
            return TextCommandResult.Error(result.Message);
        }

        api.Logger.Notification($"[TrueBorderless] {result.Message}");
        return TextCommandResult.Success(result.Message);
    }

    private TextCommandResult HandleRemoveHook(ICoreClientAPI api)
    {
        var dataPath = GamePaths.DataPath;
        var config = TrueBorderlessConfig.LoadOrCreate(dataPath);
        config.AutoInstallStartupHook = false;
        TrueBorderlessConfig.Save(dataPath, config);

        var result = RuntimeConfigHookInstaller.RemoveHook(dataPath);
        if (!result.Success)
        {
            api.Logger.Warning($"[TrueBorderless] {result.Message}");
            return TextCommandResult.Error(result.Message);
        }

        api.Logger.Notification($"[TrueBorderless] {result.Message}");
        return TextCommandResult.Success(result.Message);
    }

    private static string BuildStatusMessage()
    {
        var dataPath = GamePaths.DataPath;
        var config = TrueBorderlessConfig.Load(dataPath);
        var registered = RuntimeConfigHookInstaller.IsHookRegistered();
        var active = BorderlessController.IsBorderlessActive;

        return $"TrueBorderless: borderlessActive={active}, mode={ClientSettings.GameWindowMode}, "
            + $"activation={StartupHook.ActivationSource}, "
            + $"autoInstallStartupHook={config.AutoInstallStartupHook}, "
            + $"runtimeConfigRegistered={registered}.";
    }
}
