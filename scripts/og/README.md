# OG video / image render

Generates the looping Open Graph preview used by the landing page:

- `site/images/og-video.mp4` — 1200×630 H.264, ~7s, no audio
- `site/images/og-image.png` — matching static fallback

## Concept

**CLI → editor:** type `markdown-os open notes.md` in a terminal card, then crossfade into the WYSIWYG editor with live markdown/code preview. Matches landing typography (Inter + JetBrains Mono) and palette.

## Render

```bash
cd scripts/og
npm install
npm run render
```

Requires Google Chrome (`/usr/bin/google-chrome-stable`) and `ffmpeg`.
