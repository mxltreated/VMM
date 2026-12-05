using System;

namespace VintageLoadingScreen.Rendering;

public readonly record struct RgbaColor(double R, double G, double B, double A = 1.0);

/// <summary>
/// Curated Vintage Story color palettes for the loading screen.
/// </summary>
public sealed class ThemePalette
{
    public string Name { get; init; } = "RustAmber";
    public RgbaColor BgTop { get; init; }
    public RgbaColor BgBottom { get; init; }
    public RgbaColor BgGlow { get; init; }
    public RgbaColor PanelBg { get; init; }
    public RgbaColor PanelBorder { get; init; }
    public RgbaColor Accent { get; init; }
    public RgbaColor AccentBright { get; init; }
    public RgbaColor AccentMuted { get; init; }
    public RgbaColor TextPrimary { get; init; }
    public RgbaColor TextSecondary { get; init; }
    public RgbaColor TextMuted { get; init; }
    public RgbaColor ProgressTrack { get; init; }
    public RgbaColor Danger { get; init; }

    public static ThemePalette FromName(string? name)
    {
        return (name?.Trim().ToLowerInvariant()) switch
        {
            "temporalteal" => new ThemePalette
            {
                Name = "TemporalTeal",
                BgTop = new(0.05, 0.08, 0.10, 1.0),
                BgBottom = new(0.08, 0.14, 0.16, 1.0),
                BgGlow = new(0.14, 0.48, 0.50, 0.28),
                PanelBg = new(0.06, 0.09, 0.11, 0.84),
                PanelBorder = new(0.24, 0.62, 0.62, 0.45),
                Accent = new(0.22, 0.72, 0.70, 1.0),
                AccentBright = new(0.45, 0.90, 0.86, 1.0),
                AccentMuted = new(0.16, 0.36, 0.38, 0.70),
                TextPrimary = new(0.94, 0.96, 0.96, 1.0),
                TextSecondary = new(0.76, 0.84, 0.84, 1.0),
                TextMuted = new(0.52, 0.62, 0.64, 1.0),
                ProgressTrack = new(0.04, 0.06, 0.08, 0.92),
                Danger = new(0.85, 0.34, 0.30, 1.0)
            },
            "seraphgold" => new ThemePalette
            {
                Name = "SeraphGold",
                BgTop = new(0.08, 0.07, 0.05, 1.0),
                BgBottom = new(0.15, 0.12, 0.08, 1.0),
                BgGlow = new(0.68, 0.52, 0.22, 0.25),
                PanelBg = new(0.09, 0.08, 0.06, 0.85),
                PanelBorder = new(0.74, 0.58, 0.28, 0.48),
                Accent = new(0.82, 0.64, 0.26, 1.0),
                AccentBright = new(0.96, 0.82, 0.44, 1.0),
                AccentMuted = new(0.42, 0.33, 0.16, 0.70),
                TextPrimary = new(0.97, 0.94, 0.88, 1.0),
                TextSecondary = new(0.84, 0.78, 0.68, 1.0),
                TextMuted = new(0.60, 0.55, 0.46, 1.0),
                ProgressTrack = new(0.05, 0.04, 0.03, 0.92),
                Danger = new(0.86, 0.34, 0.28, 1.0)
            },
            "deepslate" => new ThemePalette
            {
                Name = "DeepSlate",
                BgTop = new(0.06, 0.07, 0.09, 1.0),
                BgBottom = new(0.11, 0.13, 0.16, 1.0),
                BgGlow = new(0.32, 0.42, 0.56, 0.24),
                PanelBg = new(0.08, 0.09, 0.11, 0.86),
                PanelBorder = new(0.44, 0.52, 0.62, 0.42),
                Accent = new(0.46, 0.64, 0.82, 1.0),
                AccentBright = new(0.68, 0.82, 0.96, 1.0),
                AccentMuted = new(0.24, 0.32, 0.42, 0.70),
                TextPrimary = new(0.93, 0.95, 0.98, 1.0),
                TextSecondary = new(0.75, 0.80, 0.86, 1.0),
                TextMuted = new(0.52, 0.58, 0.65, 1.0),
                ProgressTrack = new(0.04, 0.05, 0.07, 0.92),
                Danger = new(0.86, 0.34, 0.32, 1.0)
            },
            _ => new ThemePalette
            {
                Name = "RustAmber",
                BgTop = new(0.08, 0.06, 0.05, 1.0),
                BgBottom = new(0.16, 0.10, 0.07, 1.0),
                BgGlow = new(0.68, 0.36, 0.14, 0.26),
                PanelBg = new(0.09, 0.07, 0.06, 0.86),
                PanelBorder = new(0.68, 0.42, 0.22, 0.48),
                Accent = new(0.82, 0.48, 0.22, 1.0),
                AccentBright = new(0.96, 0.68, 0.34, 1.0),
                AccentMuted = new(0.42, 0.24, 0.14, 0.72),
                TextPrimary = new(0.96, 0.93, 0.88, 1.0),
                TextSecondary = new(0.84, 0.77, 0.70, 1.0),
                TextMuted = new(0.60, 0.53, 0.47, 1.0),
                ProgressTrack = new(0.05, 0.04, 0.03, 0.92),
                Danger = new(0.88, 0.33, 0.27, 1.0)
            }
        };
    }
}
