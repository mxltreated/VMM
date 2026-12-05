using System;
using System.Collections.Generic;
using System.IO;
using Newtonsoft.Json;
using Vintagestory.API.Common;
using Vintagestory.API.Config;

namespace VintageLoadingScreen.Config;

/// <summary>
/// User-configurable settings for Vintage Loading Screen, persisted in ModConfig/vintageloadingscreen.json.
/// </summary>
public sealed class LoadingScreenConfig
{
    public const string ConfigFileName = "vintageloadingscreen.json";

    public bool Enabled { get; set; } = true;
    public string Theme { get; set; } = "RustAmber";
    public bool ShowTips { get; set; } = true;
    public double TipIntervalSeconds { get; set; } = 7.5;
    public bool ShowProgressPercentage { get; set; } = true;
    public bool ShowStageChecklist { get; set; } = true;
    public bool ShowWorldDetails { get; set; } = true;
    public bool ShowElapsedAndStats { get; set; } = true;
    public string CustomBackgroundsFolder { get; set; } = "VintageLoadingScreen/backgrounds";
    public double BackgroundRotationSeconds { get; set; } = 12.0;
    public double BackgroundDimOpacity { get; set; } = 0.56;
    public List<string> CustomTips { get; set; } = new();

    public static LoadingScreenConfig LoadOrCreate(ILogger? logger = null)
    {
        try
        {
            var configDir = GamePaths.ModConfig;
            Directory.CreateDirectory(configDir);
            var filePath = Path.Combine(configDir, ConfigFileName);

            LoadingScreenConfig config;
            if (File.Exists(filePath))
            {
                var json = File.ReadAllText(filePath);
                config = JsonConvert.DeserializeObject<LoadingScreenConfig>(json) ?? new LoadingScreenConfig();
            }
            else
            {
                config = new LoadingScreenConfig();
                File.WriteAllText(filePath, JsonConvert.SerializeObject(config, Formatting.Indented));
            }

            // Ensure custom backgrounds directory exists for user drop-in images
            var bgDir = ResolveBackgroundsDirectory(config.CustomBackgroundsFolder);
            if (!string.IsNullOrEmpty(bgDir))
            {
                Directory.CreateDirectory(bgDir);
            }

            return config;
        }
        catch (Exception ex)
        {
            logger?.Warning($"[VintageLoadingScreen] Failed to load config, using defaults: {ex.Message}");
            return new LoadingScreenConfig();
        }
    }

    public static string ResolveBackgroundsDirectory(string? configuredPath)
    {
        if (string.IsNullOrWhiteSpace(configuredPath))
        {
            return Path.Combine(GamePaths.ModConfig, "VintageLoadingScreen", "backgrounds");
        }

        return Path.IsPathRooted(configuredPath)
            ? configuredPath
            : Path.Combine(GamePaths.ModConfig, configuredPath);
    }
}
