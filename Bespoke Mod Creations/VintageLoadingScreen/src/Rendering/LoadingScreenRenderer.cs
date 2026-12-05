using System;
using System.Collections.Generic;
using System.IO;
using Cairo;
using SkiaSharp;
using VintageLoadingScreen.Config;
using VintageLoadingScreen.Loading;
using VintageLoadingScreen.Tips;
using Vintagestory.API.Client;
using Vintagestory.API.MathTools;
using Vintagestory.Client;
using Vintagestory.Client.NoObf;

namespace VintageLoadingScreen.Rendering;

public readonly record struct UiRect(double X, double Y, double W, double H)
{
    public bool Contains(double px, double py) => px >= X && px <= X + W && py >= Y && py <= Y + H;
}

internal struct AmbientParticle
{
    public double X;
    public double Y;
    public double Vx;
    public double Vy;
    public double Size;
    public double Phase;
    public double BaseAlpha;
    public double Depth;
    public bool Bright;
}

/// <summary>
/// Renders the full-screen atmospheric loading overlay using split-layer GPU textures:
/// pre-baked ornate backdrop, GPU ambient particles, crossfaded screenshots,
/// a bounded animated Temporal Astrolabe centerpiece, and compact top/bottom HUD textures.
/// </summary>
public sealed class LoadingScreenRenderer : IDisposable
{
    private readonly LoadingScreenConfig _config;
    private readonly ThemePalette _theme;
    private readonly List<string> _backgroundFiles = new();
    private readonly AmbientParticle[] _particles = new AmbientParticle[36];
    private readonly Random _rng = new();

    private LoadedTexture? _bgTexture;
    private LoadedTexture? _particleTexture;
    private LoadedTexture? _customPhotoTexture;
    private LoadedTexture? _prevPhotoTexture;
    private LoadedTexture? _astrolabeTexture;
    private LoadedTexture? _topBarTexture;
    private LoadedTexture? _bottomHudTexture;

    private int _lastWidth;
    private int _lastHeight;
    private int _bgIndex;
    private double _bgTimer;
    private double _photoFade = 1.0;
    private double _animTime;

    private double _astroRedrawAccum = 1.0;
    private double _topRedrawAccum = 1.0;
    private double _bottomRedrawAccum = 1.0;

    private double _parallaxX;
    private double _parallaxY;

    private int _lastStageIndex = -1;
    private int _pulsedStageIndex = -1;
    private double _stagePulse;

    private bool _lastShowLogs;
    private bool _lastLogsHover;
    private bool _lastCancelHover;
    private bool _lastTipHover;
    private string? _lastTipText;

    public UiRect CancelButtonRect { get; private set; }
    public UiRect LogsButtonRect { get; private set; }
    public UiRect NextTipButtonRect { get; private set; }

    public int MouseX { get; set; }
    public int MouseY { get; set; }
    public bool ShowVanillaLogs { get; set; }

    public LoadingScreenRenderer(LoadingScreenConfig config)
    {
        _config = config;
        _theme = ThemePalette.FromName(config.Theme);
        DiscoverCustomBackgrounds();
        InitParticles();
    }

    private void InitParticles()
    {
        for (int i = 0; i < _particles.Length; i++)
        {
            _particles[i] = new AmbientParticle
            {
                X = _rng.NextDouble(),
                Y = _rng.NextDouble(),
                Vx = (_rng.NextDouble() - 0.5) * 0.014,
                Vy = -(0.012 + _rng.NextDouble() * 0.026),
                Size = 5.0 + _rng.NextDouble() * 13.0,
                Phase = _rng.NextDouble() * Math.PI * 2.0,
                BaseAlpha = 0.16 + _rng.NextDouble() * 0.44,
                Depth = 0.3 + _rng.NextDouble() * 0.7,
                Bright = i % 3 == 0
            };
        }
    }

    private void DiscoverCustomBackgrounds()
    {
        _backgroundFiles.Clear();
        var dir = LoadingScreenConfig.ResolveBackgroundsDirectory(_config.CustomBackgroundsFolder);
        if (!Directory.Exists(dir)) return;

        foreach (var file in Directory.EnumerateFiles(dir))
        {
            var ext = System.IO.Path.GetExtension(file).ToLowerInvariant();
            if (ext is ".png" or ".jpg" or ".jpeg" or ".webp" or ".bmp")
            {
                _backgroundFiles.Add(file);
            }
        }

        if (_backgroundFiles.Count > 1)
        {
            _bgIndex = _rng.Next(_backgroundFiles.Count);
        }
    }

    public void Render(
        GuiScreen screen,
        LoadingSnapshot snapshot,
        TipsManager tips,
        float dt)
    {
        var sm = screen.ScreenManager;
        var platform = sm?.GamePlatform;
        var api = sm?.api as ICoreClientAPI;
        if (platform == null || api == null) return;

        int w = Math.Max(1, platform.WindowSize.Width);
        int h = Math.Max(1, platform.WindowSize.Height);
        double clampedDt = Math.Clamp(dt, 0f, 0.2f);
        double scale = Math.Clamp(Math.Min(w / 1280.0, h / 720.0), 0.72, 1.55);

        _animTime += clampedDt;
        _astroRedrawAccum += clampedDt;
        _topRedrawAccum += clampedDt;
        _bottomRedrawAccum += clampedDt;

        // Track stage transitions for completion pulse
        int stageIdx = (int)snapshot.Stage;
        if (_lastStageIndex >= 0 && stageIdx > _lastStageIndex)
        {
            _stagePulse = 1.0;
            _pulsedStageIndex = _lastStageIndex;
        }
        _lastStageIndex = stageIdx;

        if (_stagePulse > 0)
        {
            _stagePulse = Math.Max(0, _stagePulse - clampedDt * 1.15);
        }

        // Smooth mouse-parallax
        double targetPx = ((MouseX / (double)w) - 0.5) * 28.0 * scale;
        double targetPy = ((MouseY / (double)h) - 0.5) * 20.0 * scale;
        double lerp = 1.0 - Math.Exp(-clampedDt * 7.5);
        _parallaxX += (targetPx - _parallaxX) * lerp;
        _parallaxY += (targetPy - _parallaxY) * lerp;

        UpdateParticles(clampedDt);

        bool sizeChanged = w != _lastWidth || h != _lastHeight;
        if (sizeChanged)
        {
            _lastWidth = w;
            _lastHeight = h;
            RebuildStaticBackdrop(platform, api, w, h, scale);
            _astroRedrawAccum = 1.0;
            _topRedrawAccum = 1.0;
            _bottomRedrawAccum = 1.0;
        }

        if (_particleTexture == null)
        {
            BuildParticleSprite(platform, api);
        }

        // Rotate custom background photos with crossfade
        if (_backgroundFiles.Count > 0)
        {
            if (_customPhotoTexture == null)
            {
                LoadCustomBackground(platform, api, _backgroundFiles[_bgIndex], crossfade: false);
            }
            else if (_backgroundFiles.Count > 1 && _config.BackgroundRotationSeconds > 1.0)
            {
                _bgTimer += clampedDt;
                if (_bgTimer >= _config.BackgroundRotationSeconds)
                {
                    _bgTimer = 0;
                    _bgIndex = (_bgIndex + 1) % _backgroundFiles.Count;
                    LoadCustomBackground(platform, api, _backgroundFiles[_bgIndex], crossfade: true);
                }
            }
        }

        if (_photoFade < 1.0)
        {
            _photoFade = Math.Min(1.0, _photoFade + clampedDt / 1.2);
            if (_photoFade >= 1.0)
            {
                _prevPhotoTexture?.Dispose();
                _prevPhotoTexture = null;
            }
        }

        bool logsHover = LogsButtonRect.Contains(MouseX, MouseY);
        bool cancelHover = CancelButtonRect.Contains(MouseX, MouseY);
        bool tipHover = NextTipButtonRect.Contains(MouseX, MouseY);
        string currentTipText = tips.CurrentTip.Text;

        bool topDirty = sizeChanged
            || _topBarTexture == null
            || ShowVanillaLogs != _lastShowLogs
            || logsHover != _lastLogsHover
            || cancelHover != _lastCancelHover
            || _topRedrawAccum >= 0.066;

        bool astroDirty = sizeChanged
            || _astrolabeTexture == null
            || _stagePulse > 0
            || _astroRedrawAccum >= 0.032;

        bool bottomDirty = sizeChanged
            || _bottomHudTexture == null
            || _stagePulse > 0
            || tipHover != _lastTipHover
            || !string.Equals(currentTipText, _lastTipText, StringComparison.Ordinal)
            || _bottomRedrawAccum >= 0.050;

        _lastShowLogs = ShowVanillaLogs;
        _lastLogsHover = logsHover;
        _lastCancelHover = cancelHover;
        _lastTipHover = tipHover;
        _lastTipText = currentTipText;

        // Compute layout geometry in screen space
        int topBarH = (int)Math.Ceiling((ShowVanillaLogs ? 68 : 88) * scale);
        int hudW = (int)Math.Min(w - 48 * scale, 840 * scale);
        int bottomHudH = (int)Math.Ceiling(((_config.ShowTips ? 214 : 138) + (_config.ShowStageChecklist ? 40 : 0)) * scale);
        int bottomHudX = (w - hudW) / 2;
        int bottomHudY = Math.Max(topBarH + 16, h - bottomHudH - (int)(26 * scale));

        int availableMidH = Math.Max(140, bottomHudY - topBarH);
        int astroSize = (int)Math.Clamp(Math.Min(w * 0.38, availableMidH * 0.86), 210, 440);
        int astroX = (int)Math.Round((w - astroSize) * 0.5 + _parallaxX);
        int astroY = (int)Math.Round(topBarH + (availableMidH - astroSize) * 0.5 + _parallaxY);

        platform.GlDisableDepthTest();
        try
        {
            if (!ShowVanillaLogs)
            {
                // 1. Custom screenshot layer (with optional crossfade)
                if (_customPhotoTexture != null && _customPhotoTexture.TextureId != 0)
                {
                    if (_prevPhotoTexture != null && _prevPhotoTexture.TextureId != 0 && _photoFade < 1.0)
                    {
                        RenderCoverPhoto(api, _prevPhotoTexture, w, h, _animTime, 489f, 1.0);
                    }
                    RenderCoverPhoto(api, _customPhotoTexture, w, h, _animTime, 490f, _photoFade);
                }

                // 2. Pre-baked atmospheric backdrop + vignette + ornate corner frame
                if (_bgTexture != null && _bgTexture.TextureId != 0)
                {
                    api.Render.Render2DTexturePremultipliedAlpha(_bgTexture.TextureId, 0, 0, w, h, 494f, null);
                }

                // 3. GPU ambient ember / temporal dust particles
                RenderParticles(api, w, h, scale);

                // 4. Bounded animated Temporal Astrolabe centerpiece
                if (astroDirty)
                {
                    _astroRedrawAccum = 0;
                    RebuildAstrolabeTexture(platform, api, astroSize, snapshot);
                }
                if (_astrolabeTexture != null && _astrolabeTexture.TextureId != 0)
                {
                    api.Render.Render2DTexturePremultipliedAlpha(
                        _astrolabeTexture.TextureId,
                        astroX,
                        astroY,
                        astroSize,
                        astroSize,
                        504f,
                        null);
                }

                // 5. Bounded Bottom HUD (progress, 6-stage strip, tips)
                if (bottomDirty)
                {
                    _bottomRedrawAccum = 0;
                    RebuildBottomHudTexture(platform, api, hudW, bottomHudH, bottomHudX, bottomHudY, scale, snapshot, tips);
                }
                if (_bottomHudTexture != null && _bottomHudTexture.TextureId != 0)
                {
                    api.Render.Render2DTexturePremultipliedAlpha(
                        _bottomHudTexture.TextureId,
                        bottomHudX,
                        bottomHudY,
                        hudW,
                        bottomHudH,
                        512f,
                        null);
                }
            }
            else
            {
                NextTipButtonRect = default;
            }

            // 6. Top bar (always visible so Hide Logs / Cancel remain clickable)
            if (topDirty)
            {
                _topRedrawAccum = 0;
                RebuildTopBarTexture(platform, api, w, topBarH, scale, snapshot);
            }
            if (_topBarTexture != null && _topBarTexture.TextureId != 0)
            {
                api.Render.Render2DTexturePremultipliedAlpha(_topBarTexture.TextureId, 0, 0, w, topBarH, 516f, null);
            }
        }
        finally
        {
            platform.GlEnableDepthTest();
        }
    }

    private void UpdateParticles(double dt)
    {
        for (int i = 0; i < _particles.Length; i++)
        {
            ref var p = ref _particles[i];
            p.X += p.Vx * dt + Math.Sin(_animTime * 0.7 + p.Phase) * 0.004 * dt;
            p.Y += p.Vy * dt;

            if (p.Y < -0.05)
            {
                p.Y = 1.05;
                p.X = _rng.NextDouble();
            }
            if (p.X < -0.05) p.X = 1.05;
            if (p.X > 1.05) p.X = -0.05;
        }
    }

    private void BuildParticleSprite(ClientPlatformAbstract platform, ICoreClientAPI api)
    {
        const int sz = 32;
        using var surface = new ImageSurface(Format.Argb32, sz, sz);
        using var ctx = new Context(surface);
        using var grad = new RadialGradient(sz * 0.5, sz * 0.5, 1, sz * 0.5, sz * 0.5, sz * 0.5);
        grad.AddColorStop(0.0, new Color(1, 1, 1, 0.95));
        grad.AddColorStop(0.35, new Color(1, 1, 1, 0.45));
        grad.AddColorStop(1.0, new Color(1, 1, 1, 0.0));
        ctx.SetSource(grad);
        ctx.Paint();

        _particleTexture = new LoadedTexture(api);
        platform.LoadOrUpdateCairoTexture(surface, true, ref _particleTexture);
    }

    private void RenderParticles(ICoreClientAPI api, int w, int h, double scale)
    {
        if (_particleTexture == null || _particleTexture.TextureId == 0) return;

        for (int i = 0; i < _particles.Length; i++)
        {
            ref readonly var p = ref _particles[i];
            double twinkle = 0.55 + 0.45 * Math.Sin(_animTime * 2.1 + p.Phase);
            float alpha = (float)Math.Clamp(p.BaseAlpha * twinkle, 0.04, 0.78);
            var c = p.Bright ? _theme.AccentBright : _theme.Accent;
            var tint = new Vec4f((float)c.R * alpha, (float)c.G * alpha, (float)c.B * alpha, alpha);

            float size = (float)(p.Size * scale);
            float px = (float)(p.X * w - _parallaxX * p.Depth * 1.4 - size * 0.5);
            float py = (float)(p.Y * h - _parallaxY * p.Depth * 1.4 - size * 0.5);

            api.Render.Render2DTexturePremultipliedAlpha(
                _particleTexture.TextureId,
                px,
                py,
                size,
                size,
                497f,
                tint);
        }
    }

    private void RenderCoverPhoto(ICoreClientAPI api, LoadedTexture tex, int screenW, int screenH, double time, float z, double alpha)
    {
        double imgAspect = (double)tex.Width / Math.Max(1, tex.Height);
        double scrAspect = (double)screenW / Math.Max(1, screenH);

        double zoom = 1.0 + 0.03 * (1.0 - Math.Cos(time * 0.18));

        double drawW, drawH;
        if (scrAspect > imgAspect)
        {
            drawW = screenW * zoom;
            drawH = (screenW / imgAspect) * zoom;
        }
        else
        {
            drawH = screenH * zoom;
            drawW = (screenH * imgAspect) * zoom;
        }

        double drawX = (screenW - drawW) * 0.5 - _parallaxX * 0.35;
        double drawY = (screenH - drawH) * 0.5 - _parallaxY * 0.35;

        float a = (float)Math.Clamp(alpha, 0.0, 1.0);
        var tint = a < 0.999f ? new Vec4f(a, a, a, a) : null;

        api.Render.Render2DTexturePremultipliedAlpha(
            tex.TextureId,
            (float)drawX,
            (float)drawY,
            (float)drawW,
            (float)drawH,
            z,
            tint);
    }

    private void LoadCustomBackground(ClientPlatformAbstract platform, ICoreClientAPI api, string path, bool crossfade)
    {
        try
        {
            using var stream = File.OpenRead(path);
            using var bitmap = SKBitmap.Decode(stream);
            if (bitmap == null) return;

            if (crossfade && _customPhotoTexture != null)
            {
                _prevPhotoTexture?.Dispose();
                _prevPhotoTexture = _customPhotoTexture;
                _photoFade = 0.0;
            }
            else
            {
                _customPhotoTexture?.Dispose();
                _photoFade = 1.0;
            }

            int texId = platform.LoadTexture(bitmap, true, 0, false);
            _customPhotoTexture = new LoadedTexture(api, texId, bitmap.Width, bitmap.Height);
        }
        catch
        {
            // Ignore corrupt/unreadable image and keep procedural backdrop
        }
    }

    private void RebuildStaticBackdrop(ClientPlatformAbstract platform, ICoreClientAPI api, int w, int h, double scale)
    {
        using var surface = new ImageSurface(Format.Argb32, w, h);
        using var ctx = new Context(surface);

        bool hasPhoto = _backgroundFiles.Count > 0;

        if (!hasPhoto)
        {
            using var grad = new LinearGradient(0, 0, 0, h);
            grad.AddColorStop(0.0, ToCairo(_theme.BgTop));
            grad.AddColorStop(1.0, ToCairo(_theme.BgBottom));
            ctx.SetSource(grad);
            ctx.Paint();

            using var glow = new RadialGradient(w * 0.5, h * 0.42, 20, w * 0.5, h * 0.42, Math.Max(w, h) * 0.55);
            glow.AddColorStop(0.0, ToCairo(_theme.BgGlow));
            glow.AddColorStop(1.0, new Color(0, 0, 0, 0));
            ctx.SetSource(glow);
            ctx.Paint();

            // Subtle architectural blueprint grid
            ctx.SetSourceRGBA(_theme.PanelBorder.R, _theme.PanelBorder.G, _theme.PanelBorder.B, 0.042);
            ctx.LineWidth = 1.0;
            double step = Math.Max(48, Math.Min(w, h) / 14.0);
            for (double x = (w % step) * 0.5; x < w; x += step)
            {
                ctx.MoveTo(x, 0);
                ctx.LineTo(x, h);
            }
            for (double y = (h % step) * 0.5; y < h; y += step)
            {
                ctx.MoveTo(0, y);
                ctx.LineTo(w, y);
            }
            ctx.Stroke();
        }
        else
        {
            double dim = Math.Clamp(_config.BackgroundDimOpacity, 0.15, 0.90);
            ctx.SetSourceRGBA(0.04, 0.04, 0.05, dim);
            ctx.Paint();
        }

        // Cinematic outer vignette
        using var vignette = new RadialGradient(w * 0.5, h * 0.46, Math.Min(w, h) * 0.24, w * 0.5, h * 0.5, Math.Max(w, h) * 0.72);
        vignette.AddColorStop(0.0, new Color(0, 0, 0, 0));
        vignette.AddColorStop(1.0, new Color(0.01, 0.01, 0.02, 0.76));
        ctx.SetSource(vignette);
        ctx.Paint();

        // Handcrafted ornate double-line brass frame + corner filigree
        DrawOrnateViewportFrame(ctx, w, h, scale);

        _bgTexture ??= new LoadedTexture(api);
        platform.LoadOrUpdateCairoTexture(surface, true, ref _bgTexture);
    }

    private void DrawOrnateViewportFrame(Context ctx, int w, int h, double scale)
    {
        double m = 14 * scale;
        double inner = 6 * scale;
        double cornerLen = 34 * scale;

        ctx.SetSourceRGBA(_theme.PanelBorder.R, _theme.PanelBorder.G, _theme.PanelBorder.B, 0.34);
        ctx.LineWidth = 1.2 * scale;
        ctx.Rectangle(m, m, w - m * 2, h - m * 2);
        ctx.Stroke();

        ctx.SetSourceRGBA(_theme.PanelBorder.R, _theme.PanelBorder.G, _theme.PanelBorder.B, 0.14);
        ctx.LineWidth = 1.0 * scale;
        ctx.Rectangle(m + inner, m + inner, w - (m + inner) * 2, h - (m + inner) * 2);
        ctx.Stroke();

        // Decorative L-brackets + diamond rivets in all 4 corners
        void DrawCorner(double cx, double cy, double sx, double sy)
        {
            ctx.SetSourceRGBA(_theme.AccentBright.R, _theme.AccentBright.G, _theme.AccentBright.B, 0.70);
            ctx.LineWidth = 2.0 * scale;
            ctx.MoveTo(cx, cy + sy * cornerLen);
            ctx.LineTo(cx, cy);
            ctx.LineTo(cx + sx * cornerLen, cy);
            ctx.Stroke();

            double d = 4.2 * scale;
            double dx = cx + sx * (inner + 6 * scale);
            double dy = cy + sy * (inner + 6 * scale);
            ctx.MoveTo(dx, dy - d);
            ctx.LineTo(dx + d, dy);
            ctx.LineTo(dx, dy + d);
            ctx.LineTo(dx - d, dy);
            ctx.ClosePath();
            ctx.SetSourceRGBA(_theme.AccentBright.R, _theme.AccentBright.G, _theme.AccentBright.B, 0.80);
            ctx.Fill();
        }

        DrawCorner(m, m, 1, 1);
        DrawCorner(w - m, m, -1, 1);
        DrawCorner(m, h - m, 1, -1);
        DrawCorner(w - m, h - m, -1, -1);
    }

    private void RebuildAstrolabeTexture(
        ClientPlatformAbstract platform,
        ICoreClientAPI api,
        int size,
        LoadingSnapshot snap)
    {
        using var surface = new ImageSurface(Format.Argb32, size, size);
        using var ctx = new Context(surface);

        double cx = size * 0.5;
        double cy = size * 0.5;
        double maxR = size * 0.44;
        double progress = Math.Clamp(snap.SmoothedProgress, 0.0, 1.0);

        // 1. Reactive inner radial aura
        double glowAlpha = 0.16 + progress * 0.18 + _stagePulse * 0.25;
        using (var aura = new RadialGradient(cx, cy, maxR * 0.05, cx, cy, maxR * 1.08))
        {
            aura.AddColorStop(0.0, new Color(_theme.AccentBright.R, _theme.AccentBright.G, _theme.AccentBright.B, glowAlpha));
            aura.AddColorStop(0.55, new Color(_theme.Accent.R, _theme.Accent.G, _theme.Accent.B, glowAlpha * 0.45));
            aura.AddColorStop(1.0, new Color(0, 0, 0, 0));
            ctx.SetSource(aura);
            ctx.Paint();
        }

        // 2. Stage-completion expanding shockwave ring
        if (_stagePulse > 0.01)
        {
            double waveR = maxR * (0.62 + (1.0 - _stagePulse) * 0.44);
            ctx.Arc(cx, cy, waveR, 0, Math.PI * 2);
            ctx.SetSourceRGBA(_theme.AccentBright.R, _theme.AccentBright.G, _theme.AccentBright.B, _stagePulse * 0.72);
            ctx.LineWidth = 2.6;
            ctx.Stroke();
        }

        ctx.Save();
        ctx.Translate(cx, cy);

        // 3. Outer graduated dial ring (60 precision ticks + 4 cardinal diamonds)
        double dialR = maxR * 0.92;
        ctx.Arc(0, 0, dialR, 0, Math.PI * 2);
        ctx.SetSourceRGBA(_theme.PanelBorder.R, _theme.PanelBorder.G, _theme.PanelBorder.B, 0.36);
        ctx.LineWidth = 1.4;
        ctx.Stroke();

        for (int i = 0; i < 60; i++)
        {
            double a = i * (Math.PI * 2.0 / 60.0);
            bool major = i % 5 == 0;
            double r1 = dialR - (major ? 10.0 : 5.0);
            ctx.MoveTo(Math.Cos(a) * r1, Math.Sin(a) * r1);
            ctx.LineTo(Math.Cos(a) * dialR, Math.Sin(a) * dialR);
            ctx.SetSourceRGBA(_theme.AccentBright.R, _theme.AccentBright.G, _theme.AccentBright.B, major ? 0.65 : 0.25);
            ctx.LineWidth = major ? 1.8 : 1.0;
            ctx.Stroke();
        }

        for (int c = 0; c < 4; c++)
        {
            double a = c * Math.PI * 0.5;
            double rx = Math.Cos(a) * (dialR + 5);
            double ry = Math.Sin(a) * (dialR + 5);
            double d = 4.0;
            ctx.MoveTo(rx, ry - d);
            ctx.LineTo(rx + d, ry);
            ctx.LineTo(rx, ry + d);
            ctx.LineTo(rx - d, ry);
            ctx.ClosePath();
            ctx.SetSourceRGBA(_theme.AccentBright.R, _theme.AccentBright.G, _theme.AccentBright.B, 0.82);
            ctx.Fill();
        }

        // 4. Outer toothed brass gear ring (clockwise)
        ctx.Save();
        ctx.Rotate(_animTime * 0.22);
        DrawToothedGearRing(ctx, maxR * 0.74, maxR * 0.81, 24,
            new RgbaColor(_theme.Accent.R, _theme.Accent.G, _theme.Accent.B, 0.58));
        ctx.Restore();

        // 5. Progress-reactive orbital arc
        double arcR = maxR * 0.65;
        ctx.Arc(0, 0, arcR, 0, Math.PI * 2);
        ctx.SetSourceRGBA(_theme.ProgressTrack.R, _theme.ProgressTrack.G, _theme.ProgressTrack.B, 0.72);
        ctx.LineWidth = 5.0;
        ctx.Stroke();

        if (progress > 0.005)
        {
            double startA = -Math.PI * 0.5;
            double endA = startA + Math.PI * 2.0 * progress;
            ctx.Arc(0, 0, arcR, startA, endA);
            ctx.SetSourceRGBA(_theme.AccentBright.R, _theme.AccentBright.G, _theme.AccentBright.B, 0.92);
            ctx.LineWidth = 4.2;
            ctx.Stroke();

            // Glowing head on progress arc
            double hx = Math.Cos(endA) * arcR;
            double hy = Math.Sin(endA) * arcR;
            ctx.Arc(hx, hy, 5.2, 0, Math.PI * 2);
            ctx.SetSourceRGBA(_theme.AccentBright.R, _theme.AccentBright.G, _theme.AccentBright.B, 0.98);
            ctx.Fill();
        }

        // 6. Counter-rotating inner gear ring
        ctx.Save();
        ctx.Rotate(-_animTime * 0.36);
        DrawToothedGearRing(ctx, maxR * 0.44, maxR * 0.51, 16,
            new RgbaColor(_theme.AccentBright.R, _theme.AccentBright.G, _theme.AccentBright.B, 0.68));
        ctx.Restore();

        // 7. Inner runic arcs & rotating 4-point compass star
        ctx.Save();
        ctx.Rotate(_animTime * 0.14);
        ctx.SetSourceRGBA(_theme.PanelBorder.R, _theme.PanelBorder.G, _theme.PanelBorder.B, 0.55);
        ctx.LineWidth = 1.6;
        ctx.Arc(0, 0, maxR * 0.32, 0.25, Math.PI - 0.25);
        ctx.Stroke();
        ctx.Arc(0, 0, maxR * 0.32, Math.PI + 0.25, Math.PI * 2 - 0.25);
        ctx.Stroke();
        ctx.Restore();

        ctx.Save();
        ctx.Rotate(_animTime * 0.45);
        DrawCompassStar(ctx, maxR * 0.25, maxR * 0.075,
            new RgbaColor(_theme.AccentBright.R, _theme.AccentBright.G, _theme.AccentBright.B, 0.92));
        ctx.Restore();

        // Temporal core dot
        ctx.Arc(0, 0, maxR * 0.065, 0, Math.PI * 2);
        SetColor(ctx, _theme.TextPrimary);
        ctx.Fill();

        ctx.Restore();

        _astrolabeTexture ??= new LoadedTexture(api);
        platform.LoadOrUpdateCairoTexture(surface, true, ref _astrolabeTexture);
    }

    private static void DrawToothedGearRing(Context ctx, double innerR, double outerR, int teeth, RgbaColor color)
    {
        double step = Math.PI * 2.0 / teeth;
        ctx.NewPath();
        for (int i = 0; i < teeth; i++)
        {
            double a0 = i * step;
            double a1 = a0 + step * 0.22;
            double a2 = a0 + step * 0.52;
            double a3 = a0 + step * 0.74;

            if (i == 0) ctx.MoveTo(Math.Cos(a0) * innerR, Math.Sin(a0) * innerR);
            else ctx.LineTo(Math.Cos(a0) * innerR, Math.Sin(a0) * innerR);

            ctx.LineTo(Math.Cos(a1) * outerR, Math.Sin(a1) * outerR);
            ctx.LineTo(Math.Cos(a2) * outerR, Math.Sin(a2) * outerR);
            ctx.LineTo(Math.Cos(a3) * innerR, Math.Sin(a3) * innerR);
        }
        ctx.ClosePath();
        ctx.SetSourceRGBA(color.R, color.G, color.B, color.A);
        ctx.LineWidth = 1.6;
        ctx.Stroke();

        ctx.Arc(0, 0, innerR * 0.88, 0, Math.PI * 2);
        ctx.SetSourceRGBA(color.R, color.G, color.B, color.A * 0.55);
        ctx.LineWidth = 1.2;
        ctx.Stroke();
    }

    private static void DrawCompassStar(Context ctx, double outerR, double innerR, RgbaColor color)
    {
        ctx.NewPath();
        for (int i = 0; i < 8; i++)
        {
            double a = i * (Math.PI / 4.0);
            double r = (i % 2 == 0) ? outerR : innerR;
            double x = Math.Cos(a) * r;
            double y = Math.Sin(a) * r;
            if (i == 0) ctx.MoveTo(x, y);
            else ctx.LineTo(x, y);
        }
        ctx.ClosePath();
        SetColor(ctx, color);
        ctx.Fill();
    }

    private void RebuildTopBarTexture(
        ClientPlatformAbstract platform,
        ICoreClientAPI api,
        int w,
        int topBarH,
        double scale,
        LoadingSnapshot snap)
    {
        using var surface = new ImageSurface(Format.Argb32, w, topBarH);
        using var ctx = new Context(surface);

        if (ShowVanillaLogs)
        {
            DrawCompactLogsTopBar(ctx, w, topBarH, scale, snap);
            _topBarTexture ??= new LoadedTexture(api);
            platform.LoadOrUpdateCairoTexture(surface, true, ref _topBarTexture);
            return;
        }

        // Translucent top header gradient
        using (var barGrad = new LinearGradient(0, 0, 0, topBarH))
        {
            barGrad.AddColorStop(0.0, new Color(_theme.PanelBg.R, _theme.PanelBg.G, _theme.PanelBg.B, 0.90));
            barGrad.AddColorStop(0.85, new Color(_theme.PanelBg.R, _theme.PanelBg.G, _theme.PanelBg.B, 0.55));
            barGrad.AddColorStop(1.0, new Color(0, 0, 0, 0));
            ctx.SetSource(barGrad);
            ctx.Paint();
        }

        double padX = 32 * scale;
        double btnH = 32 * scale;
        double btnY = 22 * scale;
        double cancelW = 104 * scale;
        double logsW = 116 * scale;
        double btnGap = 10 * scale;

        CancelButtonRect = new UiRect(w - padX - cancelW, btnY, cancelW, btnH);
        LogsButtonRect = new UiRect(CancelButtonRect.X - btnGap - logsW, btnY, logsW, btnH);

        DrawButton(ctx, LogsButtonRect, "Show Logs", scale * 0.92, LogsButtonRect.Contains(MouseX, MouseY), false);
        DrawButton(ctx, CancelButtonRect, "Cancel", scale * 0.92, CancelButtonRect.Contains(MouseX, MouseY), true);

        if (_config.ShowWorldDetails)
        {
            string modeLabel = snap.IsSingleplayer ? "SINGLEPLAYER" : "MULTIPLAYER";
            DrawPill(ctx, padX + 52 * scale, 28 * scale, modeLabel, scale * 0.92, _theme.AccentMuted, _theme.AccentBright);

            ctx.SelectFontFace("Georgia", FontSlant.Normal, FontWeight.Bold);
            ctx.SetFontSize(22 * scale);
            double titleX = padX + 114 * scale;
            double maxTitleW = Math.Max(120, LogsButtonRect.X - titleX - 20 * scale);
            SetColor(ctx, _theme.TextPrimary);
            ctx.MoveTo(titleX, 35 * scale);
            ctx.ShowText(TruncateToWidth(ctx, snap.WorldOrServerName, maxTitleW));

            var infoParts = new List<string>();
            if (!string.IsNullOrWhiteSpace(snap.Subtitle)) infoParts.Add(snap.Subtitle);
            if (_config.ShowElapsedAndStats)
            {
                infoParts.Add($"Elapsed {FormatElapsed(snap.ElapsedSeconds)}");
                if (snap.ModCount > 0) infoParts.Add($"{snap.ModCount} Mods");
                if (snap.BytesReceived > 0) infoParts.Add(LoadingStageTracker.FormatBytes(snap.BytesReceived));
            }

            if (infoParts.Count > 0)
            {
                ctx.SelectFontFace("Sans", FontSlant.Normal, FontWeight.Normal);
                ctx.SetFontSize(12 * scale);
                SetColor(ctx, _theme.TextMuted);
                ctx.MoveTo(padX, 60 * scale);
                ctx.ShowText(TruncateToWidth(ctx, string.Join("   •   ", infoParts), Math.Max(160, LogsButtonRect.X - padX - 20 * scale)));
            }
        }

        _topBarTexture ??= new LoadedTexture(api);
        platform.LoadOrUpdateCairoTexture(surface, true, ref _topBarTexture);
    }

    private void DrawCompactLogsTopBar(Context ctx, int w, int topBarH, double scale, LoadingSnapshot snap)
    {
        double bannerW = Math.Min(w - 40 * scale, 700 * scale);
        double bannerH = 52 * scale;
        double bx = (w - bannerW) * 0.5;
        double by = Math.Max(8, (topBarH - bannerH) * 0.5);

        DrawRoundedPanel(ctx, bx, by, bannerW, bannerH, 8 * scale, _theme.PanelBg, _theme.PanelBorder);

        double cancelW = 94 * scale;
        double logsW = 104 * scale;
        double btnH = 28 * scale;
        double btnY = by + (bannerH - btnH) * 0.5;

        CancelButtonRect = new UiRect(bx + bannerW - cancelW - 12 * scale, btnY, cancelW, btnH);
        LogsButtonRect = new UiRect(CancelButtonRect.X - 8 * scale - logsW, btnY, logsW, btnH);

        DrawButton(ctx, LogsButtonRect, "Hide Logs", scale * 0.88, LogsButtonRect.Contains(MouseX, MouseY), false);
        DrawButton(ctx, CancelButtonRect, "Cancel", scale * 0.88, CancelButtonRect.Contains(MouseX, MouseY), true);

        ctx.SelectFontFace("Sans", FontSlant.Normal, FontWeight.Bold);
        ctx.SetFontSize(13.5 * scale);
        SetColor(ctx, _theme.TextPrimary);
        ctx.MoveTo(bx + 16 * scale, by + 22 * scale);
        ctx.ShowText($"{snap.StageTitle}  ({(int)Math.Round(snap.SmoothedProgress * 100)}%)");

        double barW = Math.Max(80, LogsButtonRect.X - (bx + 16 * scale) - 16 * scale);
        DrawRoundedRectPath(ctx, bx + 16 * scale, by + 32 * scale, barW, 6 * scale, 3 * scale);
        SetColor(ctx, _theme.ProgressTrack);
        ctx.Fill();

        DrawRoundedRectPath(ctx, bx + 16 * scale, by + 32 * scale, Math.Max(6 * scale, barW * snap.SmoothedProgress), 6 * scale, 3 * scale);
        SetColor(ctx, _theme.AccentBright);
        ctx.Fill();
    }

    private void RebuildBottomHudTexture(
        ClientPlatformAbstract platform,
        ICoreClientAPI api,
        int hudW,
        int hudH,
        int hudScreenX,
        int hudScreenY,
        double scale,
        LoadingSnapshot snap,
        TipsManager tips)
    {
        using var surface = new ImageSurface(Format.Argb32, hudW, hudH);
        using var ctx = new Context(surface);

        // Ornate handcrafted double-bevel panel
        DrawRoundedPanel(ctx, 1, 1, hudW - 2, hudH - 2, 12 * scale, _theme.PanelBg, _theme.PanelBorder);
        DrawRoundedRectPath(ctx, 5 * scale, 5 * scale, hudW - 10 * scale, hudH - 10 * scale, 9 * scale);
        ctx.SetSourceRGBA(_theme.PanelBorder.R, _theme.PanelBorder.G, _theme.PanelBorder.B, 0.18);
        ctx.LineWidth = 1.0;
        ctx.Stroke();

        // Top accent filigree line
        using (var topLine = new LinearGradient(24 * scale, 0, hudW - 24 * scale, 0))
        {
            topLine.AddColorStop(0.0, new Color(0, 0, 0, 0));
            topLine.AddColorStop(0.5, ToCairo(_theme.AccentBright));
            topLine.AddColorStop(1.0, new Color(0, 0, 0, 0));
            ctx.SetSource(topLine);
            ctx.LineWidth = 1.6 * scale;
            ctx.MoveTo(24 * scale, 2.0);
            ctx.LineTo(hudW - 24 * scale, 2.0);
            ctx.Stroke();
        }

        double pad = 26 * scale;
        double innerW = hudW - pad * 2;
        double y = 32 * scale;

        // Stage title + percentage
        ctx.SelectFontFace("Sans", FontSlant.Normal, FontWeight.Bold);
        ctx.SetFontSize(17 * scale);
        SetColor(ctx, snap.ErrorMessage != null ? _theme.Danger : _theme.TextPrimary);
        ctx.MoveTo(pad, y);
        ctx.ShowText(snap.StageTitle);

        if (_config.ShowProgressPercentage)
        {
            string pctText = $"{(int)Math.Round(snap.SmoothedProgress * 100)}%";
            ctx.SelectFontFace("Georgia", FontSlant.Normal, FontWeight.Bold);
            ctx.SetFontSize(19 * scale);
            var ext = ctx.TextExtents(pctText);
            SetColor(ctx, _theme.AccentBright);
            ctx.MoveTo(hudW - pad - ext.Width, y);
            ctx.ShowText(pctText);
        }

        // Stage detail subtitle
        y += 20 * scale;
        ctx.SelectFontFace("Sans", FontSlant.Normal, FontWeight.Normal);
        ctx.SetFontSize(12.5 * scale);
        SetColor(ctx, snap.ErrorMessage != null ? _theme.Danger : _theme.TextSecondary);
        ctx.MoveTo(pad, y);
        ctx.ShowText(TruncateToWidth(ctx, snap.StageDetail, innerW));

        // Enhanced progress bar
        y += 14 * scale;
        double barH = 12 * scale;
        DrawRoundedRectPath(ctx, pad, y, innerW, barH, 6 * scale);
        SetColor(ctx, _theme.ProgressTrack);
        ctx.FillPreserve();
        ctx.SetSourceRGBA(_theme.PanelBorder.R, _theme.PanelBorder.G, _theme.PanelBorder.B, 0.45);
        ctx.LineWidth = 1.0;
        ctx.Stroke();

        double fillW = Math.Max(barH, innerW * snap.SmoothedProgress);
        DrawRoundedRectPath(ctx, pad, y, fillW, barH, 6 * scale);
        using (var barGrad = new LinearGradient(pad, y, pad + fillW, y))
        {
            barGrad.AddColorStop(0.0, ToCairo(_theme.Accent));
            barGrad.AddColorStop(1.0, ToCairo(_theme.AccentBright));
            ctx.SetSource(barGrad);
            ctx.Fill();
        }

        // Animated diagonal shimmer + stage completion flash
        double shimmerPos = ((_animTime * 0.62) % 1.4) - 0.2;
        double shimmerX = pad + fillW * shimmerPos;
        ctx.Save();
        DrawRoundedRectPath(ctx, pad, y, fillW, barH, 6 * scale);
        ctx.Clip();
        using (var shim = new LinearGradient(shimmerX - 44 * scale, y, shimmerX + 44 * scale, y))
        {
            shim.AddColorStop(0, new Color(1, 1, 1, 0));
            shim.AddColorStop(0.5, new Color(1, 1, 1, 0.30 + _stagePulse * 0.25));
            shim.AddColorStop(1, new Color(1, 1, 1, 0));
            ctx.SetSource(shim);
            ctx.Paint();
        }
        ctx.Restore();

        // 6-stage milestone strip
        y += barH + 22 * scale;
        if (_config.ShowStageChecklist)
        {
            int count = LoadingStageTracker.StageLabels.Length;
            double colW = innerW / count;

            for (int i = 0; i < count; i++)
            {
                double cx = pad + colW * (i + 0.5);
                bool done = i < (int)snap.Stage;
                bool active = i == (int)snap.Stage;

                if (i < count - 1)
                {
                    ctx.SetSourceRGBA(
                        done ? _theme.Accent.R : _theme.TextMuted.R,
                        done ? _theme.Accent.G : _theme.TextMuted.G,
                        done ? _theme.Accent.B : _theme.TextMuted.B,
                        done ? 0.78 : 0.22);
                    ctx.LineWidth = 1.5 * scale;
                    ctx.MoveTo(cx + 8 * scale, y);
                    ctx.LineTo(cx + colW - 8 * scale, y);
                    ctx.Stroke();
                }

                // Stage completion pulse halo
                if (_stagePulse > 0.02 && i == _pulsedStageIndex)
                {
                    double haloR = (6.0 + (1.0 - _stagePulse) * 10.0) * scale;
                    ctx.Arc(cx, y, haloR, 0, Math.PI * 2);
                    ctx.SetSourceRGBA(_theme.AccentBright.R, _theme.AccentBright.G, _theme.AccentBright.B, _stagePulse * 0.75);
                    ctx.LineWidth = 1.8;
                    ctx.Stroke();
                }

                double r = (active ? 6.0 : 4.5) * scale;
                ctx.Arc(cx, y, r, 0, Math.PI * 2);
                if (done)
                {
                    SetColor(ctx, _theme.AccentBright);
                    ctx.Fill();
                }
                else if (active)
                {
                    double pulse = 0.65 + 0.35 * Math.Sin(_animTime * 4.5);
                    ctx.SetSourceRGBA(_theme.AccentBright.R, _theme.AccentBright.G, _theme.AccentBright.B, pulse);
                    ctx.Fill();
                }
                else
                {
                    ctx.SetSourceRGBA(_theme.TextMuted.R, _theme.TextMuted.G, _theme.TextMuted.B, 0.35);
                    ctx.Fill();
                }

                ctx.SelectFontFace("Sans", FontSlant.Normal, active ? FontWeight.Bold : FontWeight.Normal);
                ctx.SetFontSize(10.5 * scale);
                var labelColor = active ? _theme.TextPrimary : (done ? _theme.TextSecondary : _theme.TextMuted);
                DrawCenteredText(ctx, LoadingStageTracker.StageLabels[i], cx, y + 18 * scale, labelColor);
            }

            y += 34 * scale;
        }

        // Integrated Tip & Lore Footer
        if (_config.ShowTips)
        {
            // Subtle divider line
            ctx.SetSourceRGBA(_theme.PanelBorder.R, _theme.PanelBorder.G, _theme.PanelBorder.B, 0.28);
            ctx.LineWidth = 1.0;
            ctx.MoveTo(pad, y);
            ctx.LineTo(hudW - pad, y);
            ctx.Stroke();

            double tipTop = y + 10 * scale;
            double tipH = hudH - tipTop - 10 * scale;
            NextTipButtonRect = new UiRect(hudScreenX + pad, hudScreenY + tipTop, innerW, tipH);

            bool tipHovered = NextTipButtonRect.Contains(MouseX, MouseY);
            var tip = tips.CurrentTip;
            double alpha = tips.CurrentAlpha(_config.TipIntervalSeconds);

            var badgeBg = new RgbaColor(_theme.AccentMuted.R, _theme.AccentMuted.G, _theme.AccentMuted.B, _theme.AccentMuted.A * alpha);
            var badgeFg = new RgbaColor(_theme.AccentBright.R, _theme.AccentBright.G, _theme.AccentBright.B, alpha);
            DrawPill(ctx, pad + 44 * scale, tipTop + 14 * scale, tip.Category, scale * 0.84, badgeBg, badgeFg);

            ctx.SelectFontFace("Sans", FontSlant.Normal, FontWeight.Normal);
            ctx.SetFontSize(10.5 * scale);
            string hint = tipHovered ? "Click for next tip  →" : "Space / Click for next tip";
            var hintExt = ctx.TextExtents(hint);
            ctx.SetSourceRGBA(
                tipHovered ? _theme.AccentBright.R : _theme.TextMuted.R,
                tipHovered ? _theme.AccentBright.G : _theme.TextMuted.G,
                tipHovered ? _theme.AccentBright.B : _theme.TextMuted.B,
                tipHovered ? 0.95 : 0.72);
            ctx.MoveTo(hudW - pad - hintExt.Width, tipTop + 18 * scale);
            ctx.ShowText(hint);

            ctx.SelectFontFace("Georgia", FontSlant.Normal, FontWeight.Normal);
            ctx.SetFontSize(13.5 * scale);
            var tipColor = new RgbaColor(_theme.TextPrimary.R, _theme.TextPrimary.G, _theme.TextPrimary.B, alpha);
            DrawWrappedText(ctx, tip.Text, pad, tipTop + 38 * scale, innerW, 18 * scale, 2, tipColor);
        }
        else
        {
            NextTipButtonRect = default;
        }

        _bottomHudTexture ??= new LoadedTexture(api);
        platform.LoadOrUpdateCairoTexture(surface, true, ref _bottomHudTexture);
    }

    private void DrawButton(Context ctx, UiRect rect, string label, double scale, bool hovered, bool isDanger)
    {
        var bg = hovered
            ? (isDanger ? new RgbaColor(0.55, 0.18, 0.16, 0.92) : new RgbaColor(_theme.AccentMuted.R, _theme.AccentMuted.G, _theme.AccentMuted.B, 0.95))
            : _theme.PanelBg;
        var border = hovered
            ? (isDanger ? _theme.Danger : _theme.AccentBright)
            : _theme.PanelBorder;

        DrawRoundedPanel(ctx, rect.X, rect.Y, rect.W, rect.H, 6 * scale, bg, border);

        ctx.SelectFontFace("Sans", FontSlant.Normal, FontWeight.Bold);
        ctx.SetFontSize(12.5 * scale);
        var ext = ctx.TextExtents(label);
        SetColor(ctx, hovered ? _theme.TextPrimary : _theme.TextSecondary);
        ctx.MoveTo(rect.X + (rect.W - ext.Width) * 0.5, rect.Y + (rect.H + ext.Height) * 0.5 - 1);
        ctx.ShowText(label);
    }

    private static void DrawPill(Context ctx, double centerX, double centerY, string text, double scale, RgbaColor bg, RgbaColor fg)
    {
        ctx.SelectFontFace("Sans", FontSlant.Normal, FontWeight.Bold);
        ctx.SetFontSize(10.5 * scale);
        var ext = ctx.TextExtents(text);
        double pw = ext.Width + 18 * scale;
        double ph = 20 * scale;
        double px = centerX - pw * 0.5;
        double py = centerY - ph * 0.5;

        DrawRoundedRectPath(ctx, px, py, pw, ph, ph * 0.5);
        SetColor(ctx, bg);
        ctx.FillPreserve();
        ctx.SetSourceRGBA(fg.R, fg.G, fg.B, fg.A * 0.45);
        ctx.LineWidth = 1.0;
        ctx.Stroke();

        SetColor(ctx, fg);
        ctx.MoveTo(centerX - ext.Width * 0.5, centerY + ext.Height * 0.35);
        ctx.ShowText(text);
    }

    private static void DrawRoundedPanel(Context ctx, double x, double y, double w, double h, double r, RgbaColor fill, RgbaColor border)
    {
        DrawRoundedRectPath(ctx, x, y, w, h, r);
        SetColor(ctx, fill);
        ctx.FillPreserve();
        SetColor(ctx, border);
        ctx.LineWidth = 1.25;
        ctx.Stroke();
    }

    private static void DrawRoundedRectPath(Context ctx, double x, double y, double w, double h, double r)
    {
        r = Math.Min(r, Math.Min(w, h) * 0.5);
        ctx.NewSubPath();
        ctx.Arc(x + w - r, y + r, r, -Math.PI * 0.5, 0);
        ctx.Arc(x + w - r, y + h - r, r, 0, Math.PI * 0.5);
        ctx.Arc(x + r, y + h - r, r, Math.PI * 0.5, Math.PI);
        ctx.Arc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
        ctx.ClosePath();
    }

    private static void DrawCenteredText(Context ctx, string text, double cx, double y, RgbaColor color)
    {
        var ext = ctx.TextExtents(text);
        SetColor(ctx, color);
        ctx.MoveTo(cx - ext.Width * 0.5, y);
        ctx.ShowText(text);
    }

    private static void DrawWrappedText(Context ctx, string text, double x, double y, double maxWidth, double lineHeight, int maxLines, RgbaColor color)
    {
        var words = text.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        var line = "";
        int lineCount = 0;

        SetColor(ctx, color);
        foreach (var word in words)
        {
            var candidate = string.IsNullOrEmpty(line) ? word : $"{line} {word}";
            if (ctx.TextExtents(candidate).Width > maxWidth && !string.IsNullOrEmpty(line))
            {
                ctx.MoveTo(x, y + lineCount * lineHeight);
                ctx.ShowText(line);
                lineCount++;
                if (lineCount >= maxLines) return;
                line = word;
            }
            else
            {
                line = candidate;
            }
        }

        if (!string.IsNullOrEmpty(line) && lineCount < maxLines)
        {
            ctx.MoveTo(x, y + lineCount * lineHeight);
            ctx.ShowText(line);
        }
    }

    private static string TruncateToWidth(Context ctx, string text, double maxWidth)
    {
        if (ctx.TextExtents(text).Width <= maxWidth) return text;
        const string ellipsis = "...";
        int len = text.Length;
        while (len > 4)
        {
            len -= 2;
            var sub = text[..len] + ellipsis;
            if (ctx.TextExtents(sub).Width <= maxWidth) return sub;
        }
        return ellipsis;
    }

    private static string FormatElapsed(double seconds)
    {
        var ts = TimeSpan.FromSeconds(Math.Max(0, seconds));
        return ts.TotalMinutes >= 1
            ? $"{(int)ts.TotalMinutes:D2}:{ts.Seconds:D2}"
            : $"{ts.Seconds}.{ts.Milliseconds / 100}s";
    }

    private static void SetColor(Context ctx, RgbaColor c) => ctx.SetSourceRGBA(c.R, c.G, c.B, c.A);
    private static Color ToCairo(RgbaColor c) => new(c.R, c.G, c.B, c.A);

    public void Dispose()
    {
        _bgTexture?.Dispose();
        _bgTexture = null;
        _particleTexture?.Dispose();
        _particleTexture = null;
        _customPhotoTexture?.Dispose();
        _customPhotoTexture = null;
        _prevPhotoTexture?.Dispose();
        _prevPhotoTexture = null;
        _astrolabeTexture?.Dispose();
        _astrolabeTexture = null;
        _topBarTexture?.Dispose();
        _topBarTexture = null;
        _bottomHudTexture?.Dispose();
        _bottomHudTexture = null;
    }
}
