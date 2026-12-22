import { Fragment, type Mark, type Node } from "prosemirror-model";
import { schema } from "../schema.ts";
import { sameContent, unindented } from "./equal.ts";
import { writtenTags } from "./expel.ts";
import { tagged } from "./html-tags.ts";
import { parseMarkdown } from "./parse.ts";
import type { ParseEnv } from "./source.ts";

/**
 * What a document reads as once written, which is what its markdown must parse back to. The
 * serializer checks its output against this and the tests check the serializer against it.
 */

const DELIMITED = new Set(["em", "strong", "strike"]);

/**
 * A paragraph markdown does not write: nothing but soft breaks (outside code, which writes them
 * as spaces) and spaces, tabs and line breaks typed into text with no formatting but emphasis
 * or strikethrough. Whitespace written as a character reference, or other than these, is
 * written as one, so it stays.
 */
export function blankParagraph(node: Node): boolean {
  return (
    node.type.name === "paragraph" &&
    node.content.content.every((child) =>
      child.type.name === "soft_break"
        ? child.marks.every((mark) => mark.type.name !== "code")
        : child.isText &&
          /^[ \t\r\n]*$/.test(child.text as string) &&
          child.marks.every((mark) => DELIMITED.has(mark.type.name)),
    )
  );
}

/** A block markdown does not write: a blank paragraph, definition or HTML block. */
export function writesNothing(node: Node): boolean {
  if (node.type.name === "source_block") return node.attrs.source.trim() === "";
  if (node.type.name === "html_block") return node.attrs.html.trim() === "";
  return blankParagraph(node);
}

/** A definition with every line after the first indented as a continuation. */
function continued(source: string): string {
  return unindented(source)
    .split("\n")
    .map((line, i) => (i === 0 || line === "" ? line : `    ${line}`))
    .join("\n");
}

/** Ways to write raw HTML or a definition, the canonical one first. */
export function rawForms(node: Node): string[] {
  if (node.type.name === "html_block") return [unindented(node.attrs.html), node.attrs.html];
  return [continued(node.attrs.source), node.attrs.source];
}

/** Raw HTML or a definition as a paragraph of its source text. */
export function sourceParagraph(node: Node): Node {
  const source = (node.attrs.html ?? node.attrs.source) as string;
  return schema.nodes.paragraph.create(null, source ? schema.text(source) : null);
}

/**
 * Whether raw HTML or a definition (anything else is not raw) reads as itself when written:
 * HTML that does not open an HTML block, or a definition edited into something else, can only
 * be written as its text.
 */
function readsAsRaw(node: Node): boolean {
  const name = node.type.name;
  if (name !== "html_block" && name !== "source_block") return true;
  return rawForms(node).some((text) => {
    const { doc } = parseMarkdown(text, { records: false, opensFile: false });
    return doc.childCount === 1 && sameContent(doc.child(0), node);
  });
}

/**
 * Whether a block ends where its text does. Raw HTML opened by a comment, `<script>`, `<?` or
 * the like goes on to its closing mark, through blank lines and any block after it.
 */
function endsItself(node: Node): boolean {
  if (node.type.name !== "html_block") return true;
  const { doc } = parseMarkdown(`${unindented(node.attrs.html)}\n\nx`, {
    records: false,
    opensFile: false,
  });
  return doc.childCount === 2 && doc.child(1).textContent === "x";
}

/** Labels of the footnotes `doc` defines. */
export function footnoteLabels(doc: Node): Set<string> {
  const labels = new Set<string>();
  doc.descendants((node) => {
    const label = /^\s*\[\^([^\]\s]+)\]:/.exec(node.attrs.source ?? "")?.[1];
    if (node.type.name === "source_block" && label) labels.add(label);
    return !node.isTextblock;
  });
  return labels;
}

/** Whether inline HTML, written after text, reads as raw HTML and not as text (`<!--` alone). */
function readsAsTag(html: string): boolean {
  const { doc } = parseMarkdown(`a${html}`, { records: false, opensFile: false });
  const raw = doc.firstChild?.maybeChild(1);
  return (
    doc.firstChild?.childCount === 2 && raw?.type.name === "html_inline" && raw.attrs.html === html
  );
}

/**
 * Inline content as markdown can write it: a footnote reference whose definition is gone is the
 * text it was written as, as is inline HTML that is not a tag; inline math or HTML with no
 * source is not written (it shows nothing, and `$$` is no math).
 */
function writtenInline(block: Node, notes: ReadonlySet<string>): Node {
  const children: Node[] = [];
  let lost = false;
  block.forEach((child) => {
    const name = child.type.name;
    const source =
      name === "math_inline" ? child.attrs.tex : name === "html_inline" ? child.attrs.html : null;
    if (source === "") {
      lost = true;
      return;
    }
    const gone = child.type.name === "footnote_ref" && !notes.has(child.attrs.label);
    const text = child.type.name === "html_inline" && !readsAsTag(child.attrs.html);
    lost ||= gone || text;
    // Code marks on an atom are not written (see `sameInline`), so neither are they on its text.
    const marks = child.marks.filter((mark) => mark.type.name !== "code");
    const node = gone
      ? schema.text(`[^${child.attrs.label}]`, marks)
      : text
        ? schema.text(child.attrs.html, marks)
        : child;
    const last = children[children.length - 1];
    if (last?.isText && node.isText && node.sameMarkup(last))
      children[children.length - 1] = schema.text(`${last.text}${node.text}`, node.marks);
    else children.push(node);
  });
  return lost ? block.copy(Fragment.from(children)) : block;
}

/**
 * `node` as markdown can hold it: blank paragraphs are not written, except the first one of a
 * list item, which is the item's line. That line can only be blank before another paragraph
 * when a task box is on it. A cell is aligned as its column is. Raw HTML or a definition that
 * would not read as itself, or raw HTML that would run on into the block after it, is a
 * paragraph of its text. `notes` are the footnote labels of the
 * whole document.
 */
export function written(node: Node, notes: ReadonlySet<string>): Node {
  if (node.isTextblock) return writtenInline(node, notes);
  if (!readsAsRaw(node)) return sourceParagraph(node);
  if (node.isAtom) return node;
  if (node.type.name === "table") return columnAligned(node, notes);
  const name = node.type.name;
  const children: Node[] = [];
  const kept = node.content.content.filter((child) => !writesNothing(child));
  kept.forEach((child, i) => {
    const runsOn = i < kept.length - 1 && !endsItself(child);
    children.push(runsOn ? sourceParagraph(child) : written(child, notes));
  });
  // The item's line is a blank paragraph when what follows it is not one, or a task box is on it.
  const blankLine = node.attrs.checked != null && writesNothing(node.firstChild as Node);
  if (name === "list_item" && (blankLine || children[0]?.type.name !== "paragraph"))
    children.unshift(schema.nodes.paragraph.create());
  if (!children.length && (name === "blockquote" || name === "doc"))
    children.push(schema.nodes.paragraph.create());
  return node.copy(Fragment.from(children));
}

/** A table whose cells take the alignment of their column: the header row's, all markdown holds. */
function columnAligned(table: Node, notes: ReadonlySet<string>): Node {
  const header = table.firstChild;
  const rows: Node[] = [];
  table.forEach((row) => {
    const cells: Node[] = [];
    row.forEach((cell, _offset, i) => {
      const align = header?.maybeChild(i)?.attrs.align ?? null;
      const content = writtenInline(cell, notes);
      cells.push(
        align === cell.attrs.align
          ? content
          : cell.type.create({ ...cell.attrs, align }, content.content),
      );
    });
    rows.push(row.copy(Fragment.from(cells)));
  });
  return table.copy(Fragment.from(rows));
}

function inlineNodes(node: Node): Node[] {
  const children: Node[] = [];
  node.forEach((child) => {
    children.push(child);
  });
  return children;
}

/**
 * `node` with every HTML tag a raw tag: the two render the same. Tags and line breaks are taken
 * as markdown writes them first: a break not written no longer parts a tag in two, and a tag
 * around no text is written as raw tags inside the formatting around it.
 */
export function rawTags(node: Node): Node {
  if (node.isTextblock) {
    if (!node.content.content.some((child) => child.marks.some(isTag))) return node;
    const pieces = tagged(writtenTags(inlineNodes(node))).map((piece) =>
      typeof piece === "string"
        ? schema.nodes.html_inline.create({ html: piece })
        : piece.mark(piece.marks.filter((mark) => !isTag(mark))),
    );
    return node.copy(Fragment.from(pieces));
  }
  if (node.isAtom) return node;
  const children: Node[] = [];
  node.forEach((child) => {
    children.push(rawTags(child));
  });
  return node.copy(Fragment.from(children));
}

function isTag(mark: Mark): boolean {
  return mark.type.name === "html_tag";
}

/** What a block written for `node` must read as, or null when markdown does not write it. */
export function expectedReading(node: Node, notes: ReadonlySet<string>): Node | null {
  return writesNothing(node) ? null : rawTags(written(node, notes));
}

/** Whether a block read back from markdown is the one expected (see `expectedReading`). */
export function readsAsExpected(read: Node, expected: Node): boolean {
  return sameContent(rawTags(read), expected);
}

/**
 * Top-level blocks `markdown` reads as (not opening a file), with the document's definitions;
 * a text with nothing written in it reads as no block.
 */
export function readBlocks(markdown: string, env: ParseEnv): Node[] {
  const { doc } = parseMarkdown(markdown, { records: false, env, opensFile: false });
  const blocks: Node[] = [];
  doc.forEach((child) => {
    blocks.push(child);
  });
  const only = blocks.length === 1 ? blocks[0] : null;
  return only && only.type.name === "paragraph" && only.content.size === 0 ? [] : blocks;
}

/** Whether `markdown` reads as exactly the blocks `expected` (see `expectedReading`). */
export function readsAs(markdown: string, expected: readonly Node[], env: ParseEnv): boolean {
  return firstMisread(readBlocks(markdown, env), expected) < 0;
}

/** Index of the first of `expected` that `blocks` do not read as, or -1 when they all do. */
export function firstMisread(blocks: readonly Node[], expected: readonly Node[]): number {
  const count = Math.min(blocks.length, expected.length);
  for (let i = 0; i < count; i++) {
    if (!readsAsExpected(blocks[i] as Node, expected[i] as Node)) return i;
  }
  return blocks.length === expected.length ? -1 : count;
}
