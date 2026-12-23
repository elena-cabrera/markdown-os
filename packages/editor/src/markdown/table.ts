import type { Node } from "prosemirror-model";
import { sameInline } from "./equal.ts";
import { checkedInline } from "./leaf.ts";
import { parseMarkdown } from "./parse.ts";
import { expectedReading } from "./reading.ts";
import { type BlockRecord, lineAt, type SourceMap } from "./source.ts";

/** A table line taken apart: indentation, outer pipes and the raw text of each cell. */
interface RowShape {
  indent: string;
  leading: boolean;
  trailing: boolean;
  cells: string[];
}

const DEFAULT_SHAPE: RowShape = { indent: "", leading: true, trailing: true, cells: [] };

function splitCells(body: string): string[] {
  const cells: string[] = [];
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    if (body[i] === "\\") i++;
    else if (body[i] === "|") {
      cells.push(body.slice(start, i));
      start = i + 1;
    }
  }
  cells.push(body.slice(start));
  return cells;
}

function rowShape(line: string): RowShape {
  const indent = /^[ \t]*/.exec(line)?.[0] ?? "";
  let body = line.slice(indent.length);
  const leading = body.startsWith("|");
  if (leading) body = body.slice(1);
  const cells = splitCells(body);
  const trailing = cells.length > 1 && (cells[cells.length - 1] as string).trim() === "";
  if (trailing) cells.pop();
  return { indent, leading, trailing, cells };
}

/** A first cell that, opening the line, could start a block (`# a`, `> a`, `1. a`, code). */
const OPENS_BLOCK = /^(?: {4}|\s*(?:[#>+*=~`<[|:$-]|\d+[.)]))/;

function joinRow(shape: RowShape, cells: string[]): string {
  const first = cells[0] as string;
  const leading =
    shape.leading || cells.length === 1 || first.trim() === "" || OPENS_BLOCK.test(first);
  const trailing =
    shape.trailing || cells.length === 1 || (cells[cells.length - 1] as string).trim() === "";
  return `${shape.indent}${leading ? "|" : ""}${cells.join("|")}${trailing ? "|" : ""}`;
}

function originalShape(
  source: SourceMap,
  table: BlockRecord | null,
  line: number,
): RowShape | null {
  return table ? rowShape(lineAt(source, table, line).rest) : null;
}

function cellMarkdown(cell: Node, source: SourceMap): string {
  if (cell.content.size === 0) return "";
  return checkedInline(cell, "cell", source, (text) => {
    const table = parseMarkdown(`| ${text} |\n| --- |`, {
      records: false,
      env: source.env,
    }).doc.child(0);
    const parsed = table.type.name === "table" ? table.child(0).child(0) : null;
    const expected = expectedReading(cell, source.env.footnotes ?? new Set());
    return !!parsed && !!expected && sameInline(parsed, expected);
  });
}

/**
 * `content` with the spaces around the original cell text, or one space each side. In a column
 * padded to align (more space on one side), that padding grows or shrinks, down to one space, so
 * the column keeps its width.
 */
function padLike(raw: string | undefined, content: string): string {
  if (raw === undefined || raw.trim() === "") return ` ${content} `;
  let lead = /^[ \t]*/.exec(raw)?.[0] as string;
  let trail = /[ \t]*$/.exec(raw)?.[0] as string;
  const room = raw.length - lead.length - content.length - trail.length;
  const fit = (pad: string) => " ".repeat(Math.max(1, pad.length + room));
  if (/^ {2,}$/.test(trail) && trail.length > lead.length) trail = fit(trail);
  else if (/^ {2,}$/.test(lead) && lead.length > trail.length) lead = fit(lead);
  return `${lead}${content}${trail}`;
}

/**
 * One table row. Cells that did not change keep their original text, padding included, so a
 * changed cell does not reflow anything else.
 */
export function rowMarkdown(
  row: Node,
  record: BlockRecord | null,
  table: BlockRecord | null,
  source: SourceMap,
): string {
  const inPlace =
    record && record.parent === table && record.node.type === row.type ? record : null;
  const original = inPlace ? originalShape(source, table, inPlace.start) : null;
  const shape =
    original ?? (table ? originalShape(source, table, table.start) : null) ?? DEFAULT_SHAPE;
  const cells: string[] = [];
  row.forEach((cell, _offset, i) => {
    const before = inPlace && i < inPlace.node.childCount ? inPlace.node.child(i) : null;
    const raw = original?.cells[i];
    if (before && raw !== undefined && cell.eq(before)) cells.push(raw);
    else cells.push(padLike(raw, cellMarkdown(cell, source)));
  });
  // A row written with fewer cells than the header reads with the others empty.
  const written = Math.max(1, original?.cells.length ?? cells.length);
  while (cells.length > written && row.child(cells.length - 1).content.size === 0) cells.pop();
  return joinRow(shape, cells.length ? cells : [" "]);
}

const ALIGN_SPEC: Record<string, string> = { left: ":---", center: ":---:", right: "---:" };

function aligns(header: Node | null): (string | null)[] {
  const out: (string | null)[] = [];
  header?.forEach((cell) => {
    out.push(cell.attrs.align);
  });
  return out;
}

/** The `| --- | :-: |` line, or null when the original one still fits the header. */
export function delimiterMarkdown(
  header: Node,
  table: BlockRecord | null,
  source: SourceMap,
): string | null {
  const wanted = aligns(header);
  const original = originalShape(source, table, (table?.start ?? 0) + 1);
  const before = aligns(table?.node.childCount ? table.node.child(0) : null);
  if (
    original &&
    before.length === wanted.length &&
    before.every((align, i) => align === wanted[i])
  )
    return null;
  const cells = wanted.map((align, i) => {
    const raw = original?.cells[i];
    return raw !== undefined && before[i] === align ? raw : ` ${ALIGN_SPEC[align ?? ""] ?? "---"} `;
  });
  return joinRow(original ?? DEFAULT_SHAPE, cells.length ? cells : [" --- "]);
}
