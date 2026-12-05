using System;
using System.IO;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Threading;

/// <summary>
/// .NET Startup Hook entry point (configured via DOTNET_STARTUP_HOOKS).
/// Runs before Vintage Story's Main() so Harmony patches are installed prior to clicking a world.
/// Must reside in the global namespace and avoid referencing game/Harmony types in Initialize().
/// </summary>
internal class StartupHook
{
    private static int _hookApplied;

    public static void Initialize()
    {
        AppDomain.CurrentDomain.AssemblyResolve += OnAssemblyResolve;

        foreach (var loaded in AppDomain.CurrentDomain.GetAssemblies())
        {
            if (IsVintagestoryLib(loaded))
            {
                TryApplyEarly();
                return;
            }
        }

        AppDomain.CurrentDomain.AssemblyLoad += OnAssemblyLoad;
    }

    private static Assembly? OnAssemblyResolve(object? sender, ResolveEventArgs args)
    {
        try
        {
            var simpleName = new AssemblyName(args.Name).Name;
            if (string.IsNullOrEmpty(simpleName)) return null;

            var libCandidate = Path.Combine(AppContext.BaseDirectory, "Lib", simpleName + ".dll");
            if (File.Exists(libCandidate))
            {
                return Assembly.LoadFrom(libCandidate);
            }
        }
        catch
        {
            // Never interfere with default assembly resolution
        }

        return null;
    }

    private static void OnAssemblyLoad(object? sender, AssemblyLoadEventArgs args)
    {
        if (!IsVintagestoryLib(args.LoadedAssembly)) return;

        AppDomain.CurrentDomain.AssemblyLoad -= OnAssemblyLoad;
        TryApplyEarly();
    }

    private static bool IsVintagestoryLib(Assembly? assembly) =>
        string.Equals(assembly?.GetName().Name, "VintagestoryLib", StringComparison.OrdinalIgnoreCase);

    [MethodImpl(MethodImplOptions.NoInlining)]
    private static void TryApplyEarly()
    {
        if (Interlocked.Exchange(ref _hookApplied, 1) != 0) return;

        try
        {
            VintageLoadingScreen.Patches.ConnectingScreenPatches.ApplyEarly();
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"[VintageLoadingScreen] StartupHook failed: {ex}");
        }
    }
}
