import { Fragment, type Mark, type Node } from "prosemirror-model";
import { schema, writableStart } from "../schema.ts";
import { LIST_TYPES, writableLoose, writableTight } from "./adjacency.ts";
import { writableUrl } from "./destinations.ts";
import { meaningfulSource, oneLine, sameContent, unindented } from "./equal.ts";
import { writtenTags } from "./expel.ts";
import { closedHtml } from "./html-block.ts";
import { tagged } from "./html-tags.ts";
import { literalSource, sourceless } from "./inline-source.ts";
import { lineFeeds } from "./lines.ts";
import { parseMarkdown } from "./parse.ts";
import type { ParseEnv } from "./source.ts";

/**
 * What a document reads as once written, which is what its markdown must parse back to. The
 * serializer checks its output against this and the tests check the serializer against it.
 */

const DELIMITED = new Set(["em", "strong", "strike"]);

/**
 * A paragraph markdown does not write: nothing but atoms with no source, soft breaks (outside
 * code, which writes them as spaces) and spaces, tabs and line breaks typed into text with no
 * formatting but emphasis or strikethrough. Whitespace written as a character reference, or
 * other than these, is written as one, so it stays.
 */
export function blankParagraph(node: Node): boolean {
  return (
    node.type.name === "paragraph" &&
    node.content.content.every((child) =>
      child.type.name === "soft_break"
        ? child.marks.every((mark) => mark.type.name !== "code")
        : sourceless(child) ||
          (child.isText &&
            /^[ \t\r\n]*$/.test(child.text as string) &&
            literalSource(child) === null &&
            child.marks.every(
              (mark) => DELIMITED.has(mark.type.name) || mark.type.name === "literal",
            )),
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

/** A footnote with the lines that went on lazily indented as its own: they go on anywhere. */
function lazyIndented(source: string): string {
  return source
    .split("\n")
    .map((line, i) => (i === 0 || line === "" || /^ {4}/.test(line) ? line : `    ${line}`))
    .join("\n");
}

/** Ways to write raw HTML (closed, see `closedHtml`) or a definition, the canonical one first. */
export function rawForms(node: Node): string[] {
  const html = lineFeeds(node.attrs.html ?? "");
  const source = lineFeeds(node.attrs.source ?? "");
  if (node.type.name === "html_block")
    return [closedHtml(meaningfulSource(node)), closedHtml(html)];
  if (node.attrs.kind === "footnote") return [source, lazyIndented(source)];
  return [continued(source), source];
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

/**
 * Whether inline HTML, written after text, reads as raw HTML and not as text (`<!--` alone). It
 * is tried on one line, as it can always be written (see `oneLine`): a line of it could open a
 * block.
 */
export function readsAsTag(html: string): boolean {
  const written = oneLine(html);
  const { doc } = parseMarkdown(`a${written}`, { records: false, opensFile: false });
  const raw = doc.firstChild?.maybeChild(1);
  return (
    doc.firstChild?.childCount === 2 &&
    raw?.type.name === "html_inline" &&
    raw.attrs.html === written
  );
}

/** An inline node with the URLs of its image and links as markdown holds them. */
function heldDestinations(node: Node): Node {
  const marks = node.marks.map((mark) =>
    mark.type.name === "link" && writableUrl(mark.attrs.href) !== mark.attrs.href
      ? mark.type.create({ ...mark.attrs, href: writableUrl(mark.attrs.href) })
      : mark,
  );
  const marked = marks.some((mark, i) => mark !== node.marks[i]) ? node.mark(marks) : node;
  if (node.type.name !== "image") return marked;
  const src = writableUrl(node.attrs.src);
  if (src === node.attrs.src) return marked;
  return node.type.create({ ...node.attrs, src }, null, marked.marks);
}

/**
 * Inline content as markdown can write it: a footnote reference whose definition is gone is the
 * text it was written as, as is inline HTML that is not a tag; inline math or HTML with no
 * source is not written (it shows nothing, and `$$` is no math); URLs have no line breaks (see
 * `destinations.ts`).
 */
function writtenInline(block: Node, notes: ReadonlySet<string>): Node {
  const children: Node[] = [];
  let lost = false;
  block.forEach((child) => {
    if (sourceless(child)) {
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
        : heldDestinations(child);
    lost ||= node !== child;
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
 * when a task box is on it. A list is tight unless a blank line must part two of its blocks, and
 * loose only when it has two (see `writableTight`), and starts at a number markdown can write
 * (see `writableStart`). A table's first row is its header (see
 * `columnAligned`). Raw HTML or a definition that would not read as itself is a paragraph of its
 * text. `notes` are the footnote labels of the whole document.
 */
export function written(node: Node, notes: ReadonlySet<string>): Node {
  if (node.isTextblock) return writtenInline(node, notes);
  if (!readsAsRaw(node)) return sourceParagraph(node);
  if (node.isAtom) return node;
  if (node.type.name === "table") return columnAligned(node, notes);
  const name = node.type.name;
  const children: Node[] = [];
  for (const child of node.content.content) {
    if (!writesNothing(child)) children.push(written(child, notes));
  }
  // The item's line is a blank paragraph when what follows it is not one, or a task box is on it.
  const blankLine = node.attrs.checked != null && writesNothing(node.firstChild as Node);
  if (name === "list_item" && (blankLine || children[0]?.type.name !== "paragraph"))
    children.unshift(schema.nodes.paragraph.create());
  if (!children.length && (name === "blockquote" || name === "doc"))
    children.push(schema.nodes.paragraph.create());
  if (LIST_TYPES.has(name)) {
    const tight = node.attrs.tight ? writableTight(children) : !writableLoose(children);
    const start = name === "ordered_list" ? { start: writableStart(node.attrs.start) } : {};
    return node.type.create({ ...node.attrs, tight, ...start }, children);
  }
  return node.copy(Fragment.from(children));
}

/**
 * A table as markdown holds it: the cells of its first row are header cells and the others are
 * not, and each takes the alignment of its column, the header row's.
 */
function columnAligned(table: Node, notes: ReadonlySet<string>): Node {
  const header = table.firstChild;
  const rows: Node[] = [];
  table.forEach((row, _offset, index) => {
    const cells: Node[] = [];
    const type = index === 0 ? schema.nodes.table_header : schema.nodes.table_cell;
    row.forEach((cell, _offset, i) => {
      const align = header?.maybeChild(i)?.attrs.align ?? null;
      const content = writtenInline(cell, notes);
      cells.push(
        align === cell.attrs.align && type === cell.type
          ? content
          : type.create({ ...cell.attrs, align }, content.content),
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
 * Top-level blocks `markdown` reads as, with the document's definitions: as the start of a
 * file when `opensFile` (where a byte order mark or a frontmatter takes lines), else as text
 * inside one. A text with nothing written in it reads as no block.
 */
export function readBlocks(markdown: string, env: ParseEnv, opensFile = false): Node[] {
  const { doc } = parseMarkdown(markdown, { records: false, env, opensFile });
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
