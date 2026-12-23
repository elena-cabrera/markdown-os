/** What must hold after any edit, checked separately so a failure says which promise broke. */
import type { Node } from "prosemirror-model";
import type { Transform } from "prosemirror-transform";
import { oneLineTex, writableTex } from "../../../../src/markdown/equal.ts";
import { writtenBreaks } from "../../../../src/markdown/expel.ts";
import { tagged } from "../../../../src/markdown/html-tags.ts";
import { parseMarkdown, type SourceMap, sameContent } from "../../../../src/markdown/index.ts";
import { changedLabels, definitions } from "../../../../src/markdown/labels.ts";
import { stripFinalEol } from "../../../../src/markdown/lines.ts";
import {
  footnoteLabels,
  rawTags,
  writesNothing,
  written as writtenBlock,
} from "../../../../src/markdown/reading.ts";

/** `doc` as markdown can hold it (see `written` in the engine). */
export function written(doc: Node): Node {
  return writtenBlock(doc, footnoteLabels(doc));
}

/** What a browser shows of raw HTML: its text, without tags and comments. */
function htmlText(html: string): string {
  return html.replace(/<!--[\s\S]*?(?:-->|$)/g, "").replace(/<[^>]*>/g, "");
}

/** What a reader sees of an inline node: its text, or the text an atom shows. */
function visible(node: Node): string {
  if (node.isText) return node.text as string;
  switch (node.type.name) {
    case "image":
      return node.attrs.alt;
    case "math_inline":
      return oneLineTex(node.attrs.tex);
    case "html_inline":
      return htmlText(node.attrs.html);
    case "footnote_ref":
      return `[^${node.attrs.label}]`;
    default:
      return " ";
  }
}

/** What a reader sees of a leaf block. */
function blockText(node: Node): string {
  switch (node.type.name) {
    case "math_block":
      return writableTex(node.attrs.tex);
    case "mermaid":
      return node.attrs.code;
    case "html_block":
      return htmlText(node.attrs.html);
    case "source_block":
      return node.attrs.source;
    case "horizontal_rule":
      return "";
    default:
      return inlineText(node);
  }
}

/**
 * Breaks markdown does not write only take whitespace out, and with it a cut between two tags.
 * Tags show nothing.
 */
function inlineText(node: Node): string {
  const children: Node[] = [];
  node.forEach((child) => {
    children.push(child);
  });
  return tagged(writtenBreaks(children))
    .map((piece) => (typeof piece === "string" ? "" : visible(piece)))
    .join("");
}

/**
 * The visible text of every leaf block, in order, whitespace collapsed. Formatting may be lost
 * where markdown cannot write it; a character lost, doubled, or moved to another block may not.
 */
export function visibleText(doc: Node): string[] {
  const out: string[] = [];
  doc.descendants((node) => {
    if (!node.isTextblock && !node.isAtom) return true;
    const text = blockText(node).replace(/\s+/g, " ").trim();
    if (text) out.push(text);
    return false;
  });
  return out;
}

export type Check = "text" | "content" | "locality" | "stable" | "revert";

/** The first promise `out`, written for `doc`, breaks, or null. */
export function checkWrite(doc: Node, out: string): "text" | "content" | null {
  const reread = parseMarkdown(out, { records: false }).doc;
  const expected = written(doc);
  const a = visibleText(reread);
  const b = visibleText(expected);
  if (a.length !== b.length || a.some((text, i) => text !== b[i])) return "text";
  return sameContent(rawTags(reread), rawTags(expected)) ? null : "content";
}

/** Labels defined differently before and after an edit, upper case, footnotes without `^`. */
function changedDefinitions(before: Node, after: Node): string[] {
  const labels = changedLabels(definitions(before).env, definitions(after).env);
  return [...labels].map((label) => label.replace(/^\^/, "").toUpperCase());
}

/**
 * Whether a block may mean something else once `labels` are defined differently: it holds one
 * of them in brackets, or a reference link, image or footnote reference to one.
 */
function refersTo(block: Node, labels: readonly string[]): boolean {
  if (!labels.length) return false;
  const text = block.textContent.replace(/\s+/g, " ").toUpperCase();
  if (labels.some((label) => text.includes(`[${label}]`) || text.includes(`[^${label}]`)))
    return true;
  const named = (value: unknown) =>
    typeof value === "string" && labels.includes(value.replace(/\s+/g, " ").trim().toUpperCase());
  let found = false;
  block.descendants((node) => {
    const link = node.marks.find((mark) => mark.attrs.kind === "ref");
    found ||=
      named(node.attrs.label) ||
      (node.attrs.kind === "ref" && (named(node.attrs.ref) || named(node.attrs.alt))) ||
      (!!link && (named(link.attrs.ref) || named(node.text)));
    return !found;
  });
  return found;
}

/**
 * Whether `next`, written as it was, would merge into a new neighbour `prev`: a list after a list
 * of its type changes marker, indented code after a list, a footnote or indented code is fenced.
 */
function wouldJoin(prev: Node | null, next: Node): boolean {
  if (!prev) return false;
  if (next.type.name.endsWith("_list")) return prev.type === next.type;
  if (next.type.name !== "code_block" || next.attrs.fence !== null) return false;
  return (
    prev.type.name.endsWith("_list") ||
    (prev.type.name === "source_block" && prev.attrs.kind === "footnote") ||
    (prev.type.name === "code_block" && prev.attrs.fence === null)
  );
}

/** Index of the nearest block from `i` going by `step` that writes anything. */
function writing(doc: Node, i: number, step: number): number {
  let j = i;
  while (j >= 0 && j < doc.childCount && writesNothing(doc.child(j))) j += step;
  return j;
}

/**
 * Top-level blocks the edit did not touch, before the first and after the last it did, keep
 * their bytes. A block copied elsewhere does not count: either copy may keep the bytes. Nor
 * does a block that refers to a definition the edit changed, which must be written again. Two
 * exceptions, where the bytes kept would read differently next to the edit:
 *  - the nearest block on each side of the edit may be written again (in canonical form), and
 *    so may the block after it when it would join that one (see `wouldJoin`);
 *  - a rule opening the file may be written `***`, where `---` would open a frontmatter.
 */
export function keepsUntouched(before: Node, after: Node, source: SourceMap, out: string): boolean {
  const labels = changedDefinitions(before, after);
  const { lines } = source;
  const copies = new Map<Node, number>();
  after.forEach((child) => {
    copies.set(child, (copies.get(child) ?? 0) + 1);
  });
  const same = (a: Node, b: Node) => a === b && copies.get(b) === 1 && !refersTo(b, labels);
  let head = 0;
  while (
    head < before.childCount &&
    head < after.childCount &&
    same(before.child(head), after.child(head))
  )
    head++;
  let tail = 0;
  while (
    tail < before.childCount - head &&
    tail < after.childCount - head &&
    same(before.child(before.childCount - 1 - tail), after.child(after.childCount - 1 - tail))
  )
    tail++;
  const resumed = after.childCount - tail;
  if (tail > 0 && wouldJoin(after.maybeChild(resumed - 1), after.child(resumed))) tail--;
  // Any edit, even one that only took blocks off the end, has a nearest block on each side.
  if (head < before.childCount || head < after.childCount || tail > 0) {
    head = Math.max(0, writing(after, head - 1, -1));
    tail = Math.max(0, after.childCount - 1 - writing(after, after.childCount - tail, 1));
    const kept = after.childCount - tail;
    if (tail > 0 && wouldJoin(after.maybeChild(kept - 1), after.child(kept))) tail--;
  }
  const first = source.top[head - 1];
  if (head > 0 && first) {
    const bom = lines.bom ? "\uFEFF" : "";
    let prefix = bom + lines.slice(0, first.end);
    let written = out;
    const rule = `${bom}***${lines.eol}`;
    if (/^---[ \t]*$/.test(lines.content(0)) && out.startsWith(rule)) {
      prefix = prefix.slice(bom.length + lines.slice(0, 1).length);
      written = out.slice(rule.length);
      if (!prefix.startsWith(lines.eol) && written.startsWith(lines.eol))
        written = written.slice(lines.eol.length);
    }
    // The last block kept may now end the file, which had no final line ending.
    if (!written.startsWith(prefix) && stripFinalEol(prefix) !== written) return false;
  }
  const last = source.top[source.top.length - tail];
  if (tail > 0 && last && last.start >= (source.frontmatter?.end ?? 0)) {
    let suffix = lines.slice(last.start, lines.count);
    if (!lines.finalEol) suffix = suffix.slice(0, suffix.length - lines.eol.length);
    if (!out.endsWith(suffix)) return false;
  }
  return true;
}

function describe(node: Node | null): string {
  if (!node) return "(none)";
  if (node.isTextblock) {
    const parts: string[] = [];
    node.forEach((child) => {
      const marks = child.marks.filter((mark) => mark.type.name !== "literal");
      const body = child.isText ? JSON.stringify(child.text) : `<${child.type.name}>`;
      parts.push(marks.length ? `${body}{${marks.map((m) => m.type.name).join(",")}}` : body);
    });
    return `${node.type.name}[${parts.join(" ")}]`;
  }
  const attrs = Object.entries(node.attrs).filter(
    ([key, value]) => key !== "sid" && value !== null,
  );
  const children: string[] = [];
  node.forEach((child) => {
    children.push(describe(child));
  });
  return `${node.type.name}${attrs.length ? JSON.stringify(Object.fromEntries(attrs)) : ""}(${children.join(", ")})`;
}

/** The first block whose visible text differs between what was written and what it reads as. */
function textDifference(want: Node, got: Node): string {
  const a = visibleText(want);
  const b = visibleText(got);
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return `want ${JSON.stringify(a.slice(i, i + 2))}\ngot  ${JSON.stringify(b.slice(i, i + 2))}`;
}

/** What differs between what was written and what it reads as: text, else the deepest blocks. */
export function difference(doc: Node, out: string): string {
  if (checkWrite(doc, out) === "text")
    return textDifference(written(doc), parseMarkdown(out, { records: false }).doc);
  let want = rawTags(written(doc));
  let got = rawTags(parseMarkdown(out, { records: false }).doc);
  for (;;) {
    if (want.inlineContent || want.type !== got.type) break;
    let i = 0;
    while (i < want.childCount && i < got.childCount && sameContent(want.child(i), got.child(i)))
      i++;
    // Every child reads right: the block itself differs (a list's tightness).
    if (i === want.childCount && i === got.childCount) break;
    if (i >= want.childCount || i >= got.childCount || want.childCount !== got.childCount) {
      const pick = (node: Node) => (i < node.childCount ? node.child(i) : null);
      return `want ${describe(pick(want))}\ngot  ${describe(pick(got))}`;
    }
    want = want.child(i);
    got = got.child(i);
  }
  return `want ${describe(want)}\ngot  ${describe(got)}`;
}

/** The document before any step of `tr`, rebuilt by inverting them. */
export function undoAll(tr: Transform): Node {
  let doc = tr.doc;
  for (let i = tr.steps.length - 1; i >= 0; i--) {
    const step = tr.steps[i] as Transform["steps"][number];
    doc = step.invert(tr.docs[i] as Node).apply(doc).doc as Node;
  }
  return doc;
}
