using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using Newtonsoft.Json;
using VintageLoadingScreen.Config;

namespace VintageLoadingScreen.Tips;

public sealed record LoadingTip(string Category, string Text);

/// <summary>
/// Manages curated survival tips, lore entries, and user-provided custom tips.
/// </summary>
public sealed class TipsManager
{
    private readonly List<LoadingTip> _tips = new();
    private readonly Random _rng = new();
    private int _currentIndex;
    private double _elapsedInTip;

    private static readonly LoadingTip[] FallbackTips =
    {
        new("SURVIVAL", "Knap flint or basalt into spearheads and knife blades on your very first day—spears can be thrown for high burst damage or used to keep wolves at a safe distance."),
        new("SURVIVAL", "Cold rain and wet clothing drain body warmth rapidly. Carry dry firewood or seek shelter in a dirt hut before nightfall."),
        new("SURVIVAL", "Press Shift+H with a block or item in hand—or hover and press H—to open the Survival Handbook and trace any crafting recipe or resource."),
        new("METALLURGY", "Keep an eye out for loose copper nuggets on the surface; they almost always mark a native copper deposit directly beneath the soil."),
        new("METALLURGY", "Charcoal burns hotter than firewood and is essential for smelting copper and bronze in a crucible. Build a sealed charcoal pit early."),
        new("AGRICULTURE", "Different crops consume N, P, or K nutrients from farmland. Rotating grains, vegetables, and flax keeps soil fertility high without waiting."),
        new("CRAFTING", "Clay forming lets you shape bowls, crocks, jugs, and crucibles. Sealed crocks filled with hearty meals can last through an entire winter."),
        new("EXPLORATION", "Mark ore finds, traders, and ruins on your map immediately. Traders stock rare gear, schematics, and seeds you may not find nearby."),
        new("TEMPORAL", "Watch your temporal gear at the bottom of the screen. If it spins counter-clockwise and drains, you are in a temporally unstable area."),
        new("LORE", "Rust-stained ruins and shattered clockwork beneath the earth whisper of an age when machines bent time itself.")
    };

    public TipsManager(LoadingScreenConfig config, string? modSourceDir = null)
    {
        LoadTips(config, modSourceDir);
        if (_tips.Count > 0)
        {
            _currentIndex = _rng.Next(_tips.Count);
        }
    }

    public LoadingTip CurrentTip => _tips.Count > 0 ? _tips[_currentIndex] : FallbackTips[0];

    public double CurrentAlpha(double intervalSeconds)
    {
        if (intervalSeconds <= 0.5) return 1.0;
        const double fadeDuration = 0.45;
        if (_elapsedInTip < fadeDuration)
            return Math.Clamp(_elapsedInTip / fadeDuration, 0.0, 1.0);
        if (_elapsedInTip > intervalSeconds - fadeDuration)
            return Math.Clamp((intervalSeconds - _elapsedInTip) / fadeDuration, 0.0, 1.0);
        return 1.0;
    }

    public bool Update(double dt, double intervalSeconds)
    {
        if (_tips.Count <= 1 || intervalSeconds <= 0) return false;
        _elapsedInTip += dt;
        if (_elapsedInTip >= intervalSeconds)
        {
            NextTip();
            return true;
        }
        return false;
    }

    public void NextTip()
    {
        if (_tips.Count <= 1) return;
        _currentIndex = (_currentIndex + 1) % _tips.Count;
        _elapsedInTip = 0;
    }

    private void LoadTips(LoadingScreenConfig config, string? modSourcePath)
    {
        _tips.Clear();

        string? tipsJson = ReadTipsJson(modSourcePath);
        if (!string.IsNullOrEmpty(tipsJson))
        {
            try
            {
                var loaded = JsonConvert.DeserializeObject<List<LoadingTip>>(tipsJson);
                if (loaded != null)
                {
                    foreach (var t in loaded)
                    {
                        if (!string.IsNullOrWhiteSpace(t.Text))
                        {
                            _tips.Add(new LoadingTip(
                                string.IsNullOrWhiteSpace(t.Category) ? "TIP" : t.Category.Trim().ToUpperInvariant(),
                                t.Text.Trim()));
                        }
                    }
                }
            }
            catch
            {
                // Fall back to built-in tips below
            }
        }

        if (_tips.Count == 0)
        {
            _tips.AddRange(FallbackTips);
        }

        if (config.CustomTips != null)
        {
            foreach (var custom in config.CustomTips)
            {
                if (!string.IsNullOrWhiteSpace(custom))
                {
                    _tips.Add(new LoadingTip("CUSTOM", custom.Trim()));
                }
            }
        }

        // Fisher-Yates shuffle so every session feels fresh
        for (int i = _tips.Count - 1; i > 0; i--)
        {
            int j = _rng.Next(i + 1);
            (_tips[i], _tips[j]) = (_tips[j], _tips[i]);
        }
    }

    private static string? ReadTipsJson(string? modSourcePath)
    {
        if (string.IsNullOrEmpty(modSourcePath)) return null;

        const string relPath = "assets/vintageloadingscreen/config/tips.json";
        if (Directory.Exists(modSourcePath))
        {
            var fullPath = Path.Combine(modSourcePath, relPath.Replace('/', Path.DirectorySeparatorChar));
            return File.Exists(fullPath) ? File.ReadAllText(fullPath) : null;
        }

        if (File.Exists(modSourcePath) && modSourcePath.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
        {
            try
            {
                using var zip = ZipFile.OpenRead(modSourcePath);
                var entry = zip.GetEntry(relPath) ?? zip.GetEntry(relPath.Replace('/', '\\'));
                if (entry != null)
                {
                    using var reader = new StreamReader(entry.Open());
                    return reader.ReadToEnd();
                }
            }
            catch
            {
                return null;
            }
        }

        return null;
    }
}
