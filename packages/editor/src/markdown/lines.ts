/**
 * Line index over the original bytes of a file. Lines are split at `\r\n`, `\n` and a lone `\r`,
 * which is how CommonMark (and markdown-it's line numbers) see them.
 */
export class LineIndex {
  /** Offset of each line's first character; `starts[count]` is the text length. */
  readonly starts: number[];
  /** Offset just past each line's content, before its line ending. */
  readonly ends: number[];
  readonly count: number;
  /** Line ending used for new lines: the first one in the file, else `\n`. */
  readonly eol: string;
  /** False when the last line has no line ending. */
  readonly finalEol: boolean;
  readonly text: string;
  /** The text starts with a byte order mark, which is not part of the first line. */
  readonly bom: boolean;

  constructor(text: string, bom: boolean) {
    this.text = text;
    this.bom = bom;
    const starts: number[] = [];
    const ends: number[] = [];
    const first = bom ? 1 : 0;
    let lineStart = first;
    let eol = "";
    for (let i = first; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      if (ch !== 10 && ch !== 13) continue;
      starts.push(lineStart);
      ends.push(i);
      if (ch === 13 && text.charCodeAt(i + 1) === 10) i++;
      if (!eol) eol = text.slice(ends[ends.length - 1], i + 1);
      lineStart = i + 1;
    }
    this.finalEol = lineStart === text.length;
    if (!this.finalEol) {
      starts.push(lineStart);
      ends.push(text.length);
    }
    starts.push(text.length);
    this.starts = starts;
    this.ends = ends;
    this.count = ends.length;
    this.eol = eol || "\n";
  }

  content(line: number): string {
    return this.text.slice(this.starts[line], this.ends[line]);
  }

  /** The line's ending; the last line gets the file's EOL even if it has none on disk. */
  eolOf(line: number): string {
    const end = this.ends[line] as number;
    const next = this.starts[line + 1] as number;
    return next > end ? this.text.slice(end, next) : this.eol;
  }

  /** Original bytes of lines `[from, to)`, every line terminated (see `eolOf`). */
  slice(from: number, to: number): string {
    if (from >= to) return "";
    const raw = this.text.slice(this.starts[from], this.starts[to]);
    return to === this.count && !this.finalEol ? raw + this.eol : raw;
  }

  isBlank(line: number): boolean {
    const end = this.ends[line] as number;
    for (let i = this.starts[line] as number; i < end; i++) {
      const ch = this.text.charCodeAt(i);
      if (ch !== 32 && ch !== 9) return false;
    }
    return true;
  }
}

/** Removes the line ending at the end of `text`, if any. */
export function stripFinalEol(text: string): string {
  if (text.endsWith("\r\n")) return text.slice(0, -2);
  if (text.endsWith("\n") || text.endsWith("\r")) return text.slice(0, -1);
  return text;
}

/**
 * Text with every line break a line feed. In code, math and diagrams markdown holds a carriage
 * return only as a line break, which reads back as a line feed.
 */
export function lineFeeds(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** Whether a line (with or without its line ending) holds nothing at all, not even spaces. */
export function emptyLine(line: string): boolean {
  return /^(?:\r\n|\r|\n)?$/.test(line);
}

/** Splits text into lines, each keeping its own line ending. */
export function splitLines(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch !== 10 && ch !== 13) continue;
    if (ch === 13 && text.charCodeAt(i + 1) === 10) i++;
    out.push(text.slice(start, i + 1));
    start = i + 1;
  }
  if (start < text.length) out.push(text.slice(start));
  return out;
}
