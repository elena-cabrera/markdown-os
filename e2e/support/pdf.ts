import { inflateSync } from "node:zlib";

/**
 * Just enough of a PDF reader for what Chromium's page.pdf() writes (plain objects, Flate
 * streams, Type0 fonts with a ToUnicode map): page sizes, link targets and the text.
 */
export interface PdfSummary {
  /** [width, height] of each page, in points. */
  pages: [number, number][];
  links: string[];
  text: string;
}

export function readPdf(bytes: Buffer): PdfSummary {
  const source = bytes.toString("latin1");
  const objects = new Map<string, { dict: string; stream: string | null }>();
  for (const found of source.matchAll(/(\d+) 0 obj\s*([\s\S]*?)endobj/g)) {
    const body = found[2] ?? "";
    const start = body.indexOf("stream");
    const dict = start < 0 ? body : body.slice(0, start);
    let stream: string | null = null;
    if (start >= 0) {
      const raw = body.slice(body.indexOf("\n", start) + 1, body.lastIndexOf("endstream"));
      const data = Buffer.from(raw, "latin1");
      stream = (/\/FlateDecode/.test(dict) ? inflateSync(data) : data).toString("latin1");
    }
    objects.set(found[1] ?? "", { dict, stream });
  }
  const ref = (dict: string, key: string) => new RegExp(`/${key} (\\d+) 0 R`).exec(dict)?.[1];

  const pages: [number, number][] = [];
  const links: string[] = [];
  const text: string[] = [];
  for (const { dict } of objects.values()) {
    for (const uri of dict.matchAll(/\/URI \(([^)]*)\)/g)) links.push(uri[1] ?? "");
    if (!/\/Type \/Page\b/.test(dict)) continue;
    const box = /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(dict);
    pages.push([Number(box?.[1]), Number(box?.[2])]);
    const fonts = new Map<string, Map<number, string>>();
    for (const font of (/\/Font <<([^>]*)>>/.exec(dict)?.[1] ?? "").matchAll(
      /\/(\w+) (\d+) 0 R/g,
    )) {
      const map = ref(objects.get(font[2] ?? "")?.dict ?? "", "ToUnicode");
      fonts.set(font[1] ?? "", toUnicode(objects.get(map ?? "")?.stream ?? ""));
    }
    const content = objects.get(ref(dict, "Contents") ?? "")?.stream ?? "";
    let font = new Map<number, string>();
    for (const op of content.matchAll(
      /\/(\w+) [\d.]+ Tf|\[((?:<[0-9A-Fa-f]*>|[-\d.\s])*)\] TJ|<([0-9A-Fa-f]*)> Tj/g,
    )) {
      if (op[1]) font = fonts.get(op[1]) ?? new Map();
      if (op[2] === undefined && op[3] === undefined) continue;
      const strings =
        op[3] !== undefined
          ? [op[3]]
          : [...(op[2] ?? "").matchAll(/<([0-9A-Fa-f]*)>/g)].map((m) => m[1] ?? "");
      for (const hex of strings) {
        for (let i = 0; i + 4 <= hex.length; i += 4)
          text.push(font.get(parseInt(hex.slice(i, i + 4), 16)) ?? "");
      }
      text.push(" ");
    }
  }
  return { pages, links, text: text.join("").replace(/\s+/g, " ") };
}

/** A ToUnicode CMap: glyph id to text. */
function toUnicode(cmap: string): Map<number, string> {
  const map = new Map<number, string>();
  const chars = (hex: string) =>
    String.fromCodePoint(...(hex.match(/.{4}/g) ?? []).map((h) => parseInt(h, 16)));
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of (block[1] ?? "").matchAll(/<(\w+)>\s*<(\w+)>/g))
      map.set(parseInt(pair[1] ?? "", 16), chars(pair[2] ?? ""));
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const range of (block[1] ?? "").matchAll(/<(\w+)>\s*<(\w+)>\s*<(\w+)>/g)) {
      const from = parseInt(range[1] ?? "", 16);
      const to = parseInt(range[2] ?? "", 16);
      const first = parseInt(range[3] ?? "", 16);
      for (let id = from; id <= to; id++) map.set(id, String.fromCodePoint(first + id - from));
    }
  }
  return map;
}
