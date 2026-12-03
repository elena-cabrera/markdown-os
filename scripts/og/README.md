# OG video / image render

Generates the looping Open Graph preview used by the landing page:

- `site/images/og-video.mp4` — 1200×630 H.264, ~7s, no audio
- `site/images/og-image.png` — matching static fallback

## Concept

**Desktop app window:** macOS-style chrome around the real editor UI (sidebar, tabs, rendered markdown, checklist, code block, floating toolbar). Subtle live checklist + ease-out scroll; no terminal/CLI. Matches landing Inter / JetBrains Mono and palette.

## Render

```bash
cd scripts/og
npm install
npm run render
```

Requires Chrome/Chromium and `ffmpeg`.

Optional env:

- `OG_ARTIFACTS` — writable dir for preview poster/GIF copies (defaults to `/opt/cursor/artifacts` when writable, otherwise `scripts/og/.artifacts`)
- `OG_CHROME` — Chrome executable path (default `/usr/bin/google-chrome-stable`)
