using System;
using System.IO;
using System.Text.Json;

namespace TrueBorderless.Config;

/// <summary>
/// Mod configuration stored at VintagestoryData/ModConfig/trueborderless.json.
/// Uses only System.Text.Json so it can be read safely inside StartupHook before game assemblies load.
/// </summary>
internal sealed class TrueBorderlessConfig
{
    public const string ConfigFileName = "trueborderless.json";

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = true,
        AllowTrailingCommas = true,
        ReadCommentHandling = JsonCommentHandling.Skip
    };

    public bool AutoInstallStartupHook { get; set; }

    public static string GetConfigPath(string dataPath) =>
        Path.Combine(dataPath, "ModConfig", ConfigFileName);

    public static TrueBorderlessConfig Load(string dataPath)
    {
        try
        {
            var path = GetConfigPath(dataPath);
            if (!File.Exists(path))
            {
                return new TrueBorderlessConfig();
            }

            var json = File.ReadAllText(path);
            return JsonSerializer.Deserialize<TrueBorderlessConfig>(json, JsonOptions)
                ?? new TrueBorderlessConfig();
        }
        catch
        {
            return new TrueBorderlessConfig();
        }
    }

    public static TrueBorderlessConfig LoadOrCreate(string dataPath)
    {
        var path = GetConfigPath(dataPath);
        if (!File.Exists(path))
        {
            var defaults = new TrueBorderlessConfig();
            Save(dataPath, defaults);
            return defaults;
        }

        return Load(dataPath);
    }

    public static void Save(string dataPath, TrueBorderlessConfig config)
    {
        var path = GetConfigPath(dataPath);
        var dir = Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(dir))
        {
            Directory.CreateDirectory(dir);
        }

        var json = JsonSerializer.Serialize(config, JsonOptions) + Environment.NewLine;
        File.WriteAllText(path, json);
    }
}
