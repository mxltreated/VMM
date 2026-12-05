using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;
using TrueBorderless.Config;

namespace TrueBorderless.Startup;

internal readonly record struct HookOpResult(bool Success, string Message);

/// <summary>
/// Manages opt-in registration of TrueBorderless.dll in Vintagestory.runtimeconfig.json
/// (runtimeOptions.configProperties.STARTUP_HOOKS) for standalone Frame-1 launches without VMM,
/// plus self-healing cleanup if the mod is removed or disabled in Mods/.
/// Uses only .NET BCL types so it can run safely inside StartupHook.Initialize().
/// </summary>
internal static class RuntimeConfigHookInstaller
{
    public const string DllFileName = "TrueBorderless.dll";
    public const string RuntimeConfigFileName = "Vintagestory.runtimeconfig.json";
    private const string BackupFileName = "Vintagestory.runtimeconfig.json.trueborderless.bak";
    private const string SourceMetadataFileName = "hook-source.txt";
    private const string StartupHooksKey = "STARTUP_HOOKS";

    private static readonly JsonDocumentOptions ParseOptions = new()
    {
        CommentHandling = JsonCommentHandling.Skip,
        AllowTrailingCommas = true
    };

    private static readonly JsonSerializerOptions WriteOptions = new()
    {
        WriteIndented = true
    };

    public static string GetRuntimeConfigPath(string? baseDir = null) =>
        Path.Combine(baseDir ?? AppContext.BaseDirectory, RuntimeConfigFileName);

    public static string GetHookStoreDir(string dataPath) =>
        Path.Combine(dataPath, "ModData", "TrueBorderless");

    public static string GetHookDllPath(string dataPath) =>
        Path.Combine(GetHookStoreDir(dataPath), DllFileName);

    public static bool IsLoadedViaEnvVar()
    {
        var envHooks = Environment.GetEnvironmentVariable("DOTNET_STARTUP_HOOKS");
        if (string.IsNullOrWhiteSpace(envHooks))
        {
            return false;
        }

        foreach (var entry in envHooks.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            if (IsMatchingHookEntry(entry))
            {
                return true;
            }
        }

        return false;
    }

    public static bool IsHookRegistered(string? runtimeConfigPath = null)
    {
        try
        {
            var path = runtimeConfigPath ?? GetRuntimeConfigPath();
            if (!File.Exists(path))
            {
                return false;
            }

            var root = JsonNode.Parse(File.ReadAllText(path), documentOptions: ParseOptions)?.AsObject();
            var configProps = root?["runtimeOptions"]?["configProperties"] as JsonObject;
            var existing = configProps?[StartupHooksKey]?.GetValue<string?>();
            if (string.IsNullOrWhiteSpace(existing))
            {
                return false;
            }

            return SplitHookEntries(existing).Any(IsMatchingHookEntry);
        }
        catch
        {
            return false;
        }
    }

    public static HookOpResult InstallHook(string? modSourcePath, string dataPath, string? runtimeConfigPath = null)
    {
        if (string.IsNullOrWhiteSpace(dataPath))
        {
            return new HookOpResult(false, "Vintage Story data path is empty.");
        }

        var targetRuntimeConfig = runtimeConfigPath ?? GetRuntimeConfigPath();
        if (!File.Exists(targetRuntimeConfig))
        {
            return new HookOpResult(false, $"Could not find {RuntimeConfigFileName} at {targetRuntimeConfig}.");
        }

        byte[] dllBytes;
        try
        {
            dllBytes = ReadSourceDllBytes(modSourcePath);
        }
        catch (Exception ex)
        {
            return new HookOpResult(false, $"Could not read {DllFileName} from mod source: {ex.Message}");
        }

        var hookDir = GetHookStoreDir(dataPath);
        var hookDllPath = GetHookDllPath(dataPath);

        try
        {
            Directory.CreateDirectory(hookDir);

            var needsWrite = !File.Exists(hookDllPath);
            if (!needsWrite)
            {
                try
                {
                    var existingBytes = File.ReadAllBytes(hookDllPath);
                    needsWrite = !existingBytes.AsSpan().SequenceEqual(dllBytes);
                }
                catch
                {
                    needsWrite = true;
                }
            }

            if (needsWrite)
            {
                try
                {
                    File.WriteAllBytes(hookDllPath, dllBytes);
                }
                catch (IOException) when (File.Exists(hookDllPath))
                {
                    // If the DLL is currently loaded by this process, keep the existing file if present.
                }
            }

            File.WriteAllText(Path.Combine(hookDir, SourceMetadataFileName), dataPath);
        }
        catch (Exception ex)
        {
            return new HookOpResult(false, $"Failed to stage {DllFileName} in {hookDir}: {ex.Message}");
        }

        try
        {
            EnsureBackupExists(targetRuntimeConfig);

            var root = ParseRuntimeConfigObject(targetRuntimeConfig);
            var runtimeOptions = GetOrCreateObject(root, "runtimeOptions");
            var configProperties = GetOrCreateObject(runtimeOptions, "configProperties");

            var entries = SplitHookEntries(configProperties[StartupHooksKey]?.GetValue<string?>())
                .Where(e => !IsMatchingHookEntry(e))
                .ToList();

            entries.Add(hookDllPath);
            configProperties[StartupHooksKey] = string.Join(Path.PathSeparator, entries);

            WriteJsonAtomically(targetRuntimeConfig, root);
            return new HookOpResult(
                true,
                $"Startup hook installed in {RuntimeConfigFileName}. Restart Vintage Story for Frame-1 Borderless Fullscreen.");
        }
        catch (UnauthorizedAccessException ex)
        {
            return new HookOpResult(
                false,
                $"Permission denied updating {targetRuntimeConfig} ({ex.Message}). Run once as administrator or install the game outside Program Files.");
        }
        catch (Exception ex)
        {
            return new HookOpResult(false, $"Failed to update {targetRuntimeConfig}: {ex.Message}");
        }
    }

    public static HookOpResult RemoveHook(string? dataPath = null, string? runtimeConfigPath = null)
    {
        var targetRuntimeConfig = runtimeConfigPath ?? GetRuntimeConfigPath();

        try
        {
            if (File.Exists(targetRuntimeConfig))
            {
                var root = ParseRuntimeConfigObject(targetRuntimeConfig);
                var configProps = root["runtimeOptions"]?["configProperties"] as JsonObject;
                if (configProps != null && configProps.ContainsKey(StartupHooksKey))
                {
                    var remaining = SplitHookEntries(configProps[StartupHooksKey]?.GetValue<string?>())
                        .Where(e => !IsMatchingHookEntry(e))
                        .ToList();

                    if (remaining.Count == 0)
                    {
                        configProps.Remove(StartupHooksKey);
                    }
                    else
                    {
                        configProps[StartupHooksKey] = string.Join(Path.PathSeparator, remaining);
                    }

                    WriteJsonAtomically(targetRuntimeConfig, root);
                }
            }
        }
        catch (UnauthorizedAccessException ex)
        {
            return new HookOpResult(false, $"Permission denied updating {targetRuntimeConfig}: {ex.Message}");
        }
        catch (Exception ex)
        {
            return new HookOpResult(false, $"Failed to update {targetRuntimeConfig}: {ex.Message}");
        }

        if (!string.IsNullOrWhiteSpace(dataPath))
        {
            TryDeleteFileQuietly(Path.Combine(GetHookStoreDir(dataPath), SourceMetadataFileName));
            TryDeleteFileQuietly(GetHookDllPath(dataPath));
        }

        return new HookOpResult(
            true,
            $"Startup hook removed from {RuntimeConfigFileName}.");
    }

    public static string? ResolveDataPathEarly(string assemblyLocation)
    {
        var cmdArgs = Environment.GetCommandLineArgs();
        for (var i = 0; i < cmdArgs.Length; i++)
        {
            var arg = cmdArgs[i];
            if (string.Equals(arg, "--dataPath", StringComparison.OrdinalIgnoreCase) && i + 1 < cmdArgs.Length)
            {
                var value = cmdArgs[i + 1].Trim().Trim('"');
                if (!string.IsNullOrEmpty(value))
                {
                    return value;
                }
            }
            else if (arg.StartsWith("--dataPath=", StringComparison.OrdinalIgnoreCase))
            {
                var value = arg["--dataPath=".Length..].Trim().Trim('"');
                if (!string.IsNullOrEmpty(value))
                {
                    return value;
                }
            }
        }

        if (!string.IsNullOrWhiteSpace(assemblyLocation))
        {
            var asmDir = Path.GetDirectoryName(assemblyLocation);
            if (!string.IsNullOrEmpty(asmDir))
            {
                var metaPath = Path.Combine(asmDir, SourceMetadataFileName);
                try
                {
                    if (File.Exists(metaPath))
                    {
                        var stored = File.ReadAllText(metaPath).Trim();
                        if (!string.IsNullOrEmpty(stored))
                        {
                            return stored;
                        }
                    }
                }
                catch
                {
                    // Fall back to default AppData path
                }
            }
        }

        var appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
        if (string.IsNullOrWhiteSpace(appData))
        {
            return null;
        }

        return Path.Combine(appData, "VintagestoryData");
    }

    public static bool IsModEnabledInModsFolder(string dataPath)
    {
        if (string.IsNullOrWhiteSpace(dataPath))
        {
            return false;
        }

        var modsDir = Path.Combine(dataPath, "Mods");
        if (!Directory.Exists(modsDir))
        {
            return false;
        }

        try
        {
            foreach (var dir in Directory.EnumerateDirectories(modsDir))
            {
                var name = Path.GetFileName(dir);
                if (string.Equals(name, "trueborderless", StringComparison.OrdinalIgnoreCase)
                    && File.Exists(Path.Combine(dir, DllFileName)))
                {
                    return true;
                }
            }

            foreach (var file in Directory.EnumerateFiles(modsDir))
            {
                var name = Path.GetFileName(file);
                if (name.StartsWith("trueborderless", StringComparison.OrdinalIgnoreCase)
                    && name.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }
        }
        catch
        {
            return false;
        }

        return false;
    }

    public static bool ShouldActivateFromRuntimeConfig(
        string assemblyLocation,
        out string? resolvedDataPath,
        string? runtimeConfigPath = null)
    {
        resolvedDataPath = ResolveDataPathEarly(assemblyLocation);
        if (string.IsNullOrWhiteSpace(resolvedDataPath))
        {
            return false;
        }

        if (!IsModEnabledInModsFolder(resolvedDataPath))
        {
            RemoveHook(resolvedDataPath, runtimeConfigPath);
            return false;
        }

        var config = TrueBorderlessConfig.Load(resolvedDataPath);
        if (!config.AutoInstallStartupHook)
        {
            RemoveHook(resolvedDataPath, runtimeConfigPath);
            return false;
        }

        return true;
    }

    private static byte[] ReadSourceDllBytes(string? modSourcePath)
    {
        if (!string.IsNullOrWhiteSpace(modSourcePath))
        {
            if (File.Exists(modSourcePath) && modSourcePath.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
            {
                using var archive = ZipFile.OpenRead(modSourcePath);
                var entry = archive.Entries.FirstOrDefault(e =>
                    string.Equals(Path.GetFileName(e.FullName.Replace('\\', '/')), DllFileName, StringComparison.OrdinalIgnoreCase));

                if (entry == null)
                {
                    throw new FileNotFoundException($"Could not locate {DllFileName} inside {modSourcePath}.");
                }

                using var stream = entry.Open();
                using var ms = new MemoryStream();
                stream.CopyTo(ms);
                return ms.ToArray();
            }

            if (Directory.Exists(modSourcePath))
            {
                var candidate = Path.Combine(modSourcePath, DllFileName);
                if (File.Exists(candidate))
                {
                    return File.ReadAllBytes(candidate);
                }
            }
        }

        var selfLocation = typeof(RuntimeConfigHookInstaller).Assembly.Location;
        if (!string.IsNullOrWhiteSpace(selfLocation) && File.Exists(selfLocation))
        {
            return File.ReadAllBytes(selfLocation);
        }

        throw new FileNotFoundException($"Unable to resolve {DllFileName} bytes.");
    }

    private static void EnsureBackupExists(string targetRuntimeConfig)
    {
        var dir = Path.GetDirectoryName(targetRuntimeConfig);
        if (string.IsNullOrEmpty(dir))
        {
            return;
        }

        var backupPath = Path.Combine(dir, BackupFileName);
        if (!File.Exists(backupPath))
        {
            File.Copy(targetRuntimeConfig, backupPath, overwrite: false);
        }
    }

    private static JsonObject ParseRuntimeConfigObject(string path)
    {
        var json = File.ReadAllText(path);
        var node = JsonNode.Parse(json, documentOptions: ParseOptions);
        return node as JsonObject
            ?? throw new InvalidDataException($"{RuntimeConfigFileName} root is not a JSON object.");
    }

    private static JsonObject GetOrCreateObject(JsonObject parent, string propertyName)
    {
        if (parent[propertyName] is JsonObject existing)
        {
            return existing;
        }

        var created = new JsonObject();
        parent[propertyName] = created;
        return created;
    }

    private static IEnumerable<string> SplitHookEntries(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
        {
            return Array.Empty<string>();
        }

        return raw.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
    }

    private static bool IsMatchingHookEntry(string entry)
    {
        var fileName = Path.GetFileName(entry.Trim().Trim('"'));
        return string.Equals(fileName, DllFileName, StringComparison.OrdinalIgnoreCase);
    }

    private static void WriteJsonAtomically(string targetPath, JsonObject root)
    {
        var formatted = root.ToJsonString(WriteOptions) + Environment.NewLine;
        var dir = Path.GetDirectoryName(targetPath);
        if (string.IsNullOrEmpty(dir))
        {
            File.WriteAllText(targetPath, formatted);
            return;
        }

        var tempPath = Path.Combine(dir, $"{Path.GetFileName(targetPath)}.tmp.{Environment.ProcessId}");
        try
        {
            File.WriteAllText(tempPath, formatted);
            File.Move(tempPath, targetPath, overwrite: true);
        }
        catch
        {
            TryDeleteFileQuietly(tempPath);
            File.WriteAllText(targetPath, formatted);
        }
    }

    private static void TryDeleteFileQuietly(string path)
    {
        try
        {
            if (File.Exists(path))
            {
                File.Delete(path);
            }
        }
        catch
        {
            // Best-effort cleanup (DLL may still be loaded in current process)
        }
    }
}
