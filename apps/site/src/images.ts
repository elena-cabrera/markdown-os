import { type Html, html } from "./html.ts";

/** Written by scripts/capture.ts: size of each capture and the widths it was encoded at. */
export type ImageManifest = Record<string, { width: number; height: number; widths: number[] }>;

const FORMATS = ["avif", "webp"] as const;
const DARK = "(prefers-color-scheme: dark)";

export interface Shot {
  /** Capture name without the scheme, such as "editor" for editor-light and editor-dark. */
  name: string;
  /** Media query this shot is for; the last shot of a picture has none. */
  media?: string;
}

export interface PictureOptions {
  shots: Shot[];
  alt: string;
  sizes: string;
  /** The image is the largest thing in the first viewport. */
  priority?: boolean;
}

/** `<picture>` with AVIF and WebP, light and dark, and art direction between `shots`. */
export function picture(
  manifest: ImageManifest,
  url: (file: string) => string,
  { shots, alt, sizes, priority = false }: PictureOptions,
): Html {
  const entry = (name: string) => {
    const found = manifest[name];
    if (!found) throw new Error(`Image ${name} is missing from images/manifest.json`);
    return found;
  };
  const srcset = (name: string, format: string) =>
    entry(name)
      .widths.map((width) => `${url(`${name}-${width}.${format}`)} ${width}w`)
      .join(", ");
  const sources = shots.flatMap((shot) =>
    (["dark", "light"] as const).flatMap((scheme) => {
      const name = `${shot.name}-${scheme}`;
      const media = [shot.media, scheme === "dark" ? DARK : undefined]
        .filter(Boolean)
        .join(" and ");
      const { width, height } = entry(name);
      return FORMATS.map(
        (format) =>
          html`<source type="image/${format}"${media ? html` media="${media}"` : null} srcset="${srcset(name, format)}" sizes="${sizes}" width="${width}" height="${height}">`,
      );
    }),
  );
  const fallback = `${shots.at(-1)?.name}-light`;
  const { width, height, widths } = entry(fallback);
  const middle = widths[Math.floor(widths.length / 2)];
  return html`<picture>${sources}<img src="${url(`${fallback}-${middle}.webp`)}" alt="${alt}" width="${width}" height="${height}" ${priority ? html`fetchpriority="high"` : html`loading="lazy"`} decoding="async"></picture>`;
}
