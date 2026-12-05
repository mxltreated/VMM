using System.IO;
using VintageLoadingScreen.Config;
using VintageLoadingScreen.Patches;
using Vintagestory.API.Common;

namespace VintageLoadingScreen;

/// <summary>
/// Client-side ModSystem entry point for Vintage Loading Screen.
/// Hooks GuiScreenConnectingToServer in StartPre so the enhanced loading screen takes over immediately.
/// </summary>
public sealed class VintageLoadingScreenModSystem : ModSystem
{
    public override bool ShouldLoad(EnumAppSide forSide) => forSide == EnumAppSide.Client;

    public override double ExecuteOrder() => 0.0;

    public override void StartPre(ICoreAPI api)
    {
        var config = LoadingScreenConfig.LoadOrCreate(api.Logger);
        if (!config.Enabled)
        {
            api.Logger.Notification("[VintageLoadingScreen] Disabled via config.");
            return;
        }

        ConnectingScreenPatches.Apply(config, Mod?.SourcePath);
        api.Logger.Notification($"[VintageLoadingScreen] Initialized (Theme: {config.Theme}).");
    }
}
