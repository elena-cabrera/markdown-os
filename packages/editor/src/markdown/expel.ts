import type { Mark, Node } from "prosemirror-model";
import { schema } from "../schema.ts";
import { append } from "./arrays.ts";
import { closingTag, markTag } from "./html-tags.ts";

/** Marks written as `*`, `**` or `~~`, which cannot open after or close before whitespace. */
const DELIMITED = ["strike", "strong", "em"];

function strip(node: Node, from: number, to: number, mark: Mark): Node {
  return (node.isText ? node.cut(from, to) : node).mark(mark.removeFromSet(node.marks));
}

function isLiteral(mark: Mark): boolean {
  return mark.type.name === "literal";
}

function isBreak(node: Node | undefined): boolean {
  return node?.type.name === "soft_break" || node?.type.name === "hard_break";
}

/** Leading whitespace of a node: a line break, or the spaces opening a text. */
function leadingSpace(node: Node): number {
  if (isBreak(node)) return node.nodeSize;
  return node.isText ? (/^\s+/u.exec(node.text as string)?.[0] ?? "").length : 0;
}

function trailingSpace(node: Node): number {
  if (isBreak(node)) return node.nodeSize;
  return node.isText ? (/\s+$/u.exec(node.text as string)?.[0] ?? "").length : 0;
}

/** A run of nodes that all carry `mark`, with the whitespace at both ends taken out of it. */
function trimRun(run: Node[], mark: Mark): Node[] {
  const lead: Node[] = [];
  const trail: Node[] = [];
  const body = [...run];
  while (body.length) {
    const node = body[0] as Node;
    const size = leadingSpace(node);
    if (!size) break;
    lead.push(strip(node, 0, size, mark));
    if (size < node.nodeSize) {
      body[0] = node.cut(size);
      break;
    }
    body.shift();
  }
  while (body.length) {
    const node = body[body.length - 1] as Node;
    const size = trailingSpace(node);
    if (!size) break;
    trail.unshift(strip(node, node.nodeSize - size, node.nodeSize, mark));
    if (size < node.nodeSize) {
      body[body.length - 1] = node.cut(0, node.nodeSize - size);
      break;
    }
    body.pop();
  }
  return [...lead, ...body, ...trail];
}

/**
 * The same emphasis written `*` on one node and `_` on the next is still one run: every node
 * takes the mark as the run started it.
 */
function unifyMarkup(nodes: Node[]): Node[] {
  const out: Node[] = [];
  for (const node of nodes) {
    const prev = out[out.length - 1];
    let marks = node.marks;
    for (const mark of node.marks) {
      const same = DELIMITED.includes(mark.type.name) ? mark.type.isInSet(prev?.marks ?? []) : null;
      if (same && !same.eq(mark)) marks = same.addToSet(mark.removeFromSet(marks));
    }
    out.push(marks === node.marks ? node : node.mark(marks));
  }
  return out;
}

/**
 * Marks other than `name` of a node whose ends the most careful writing takes as ends of a run
 * of `name` too.
 */
function otherFormatting(node: Node, name: string): readonly Mark[] {
  return node.marks.filter((mark) => !["code", "literal", name].includes(mark.type.name));
}

/**
 * The links and tags a run starting at `index` is inside of: those already open there. Where one
 * of them ends, the run closes with it and opens again. Those opened in the run nest in it.
 */
function enclosing(nodes: Node[], index: number): readonly Mark[] {
  const before = nodes[index - 1]?.marks ?? [];
  return (nodes[index] as Node).marks.filter(
    (mark) => (mark.type.name === "link" || mark.type.name === "html_tag") && mark.isInSet(before),
  );
}

function sameMarkSet(a: readonly Mark[], b: readonly Mark[]): boolean {
  return a.length === b.length && a.every((mark, i) => mark.eq(b[i] as Mark));
}

function expelMark(nodes: Node[], name: string, split: boolean): Node[] {
  const out: Node[] = [];
  let i = 0;
  while (i < nodes.length) {
    const mark = (nodes[i] as Node).marks.find((m) => m.type.name === name);
    if (!mark) {
      out.push(nodes[i] as Node);
      i++;
      continue;
    }
    const outer = enclosing(nodes, i);
    const others = otherFormatting(nodes[i] as Node, name);
    let end = i;
    while (
      end < nodes.length &&
      mark.isInSet((nodes[end] as Node).marks) &&
      (split
        ? sameMarkSet(otherFormatting(nodes[end] as Node, name), others)
        : outer.every((around) => around.isInSet((nodes[end] as Node).marks)))
    )
      end++;
    append(out, trimRun(nodes.slice(i, end), mark));
    i = end;
  }
  return out;
}

/**
 * Line breaks typed into text (a code block joined into a paragraph) are soft breaks, without
 * the spaces and tabs around them, which markdown drops. Inside a code span a line break is a
 * space.
 */
function breakLines(nodes: Node[]): Node[] {
  const out: Node[] = [];
  for (const node of nodes) {
    const text = node.text;
    // Text written as a character reference stays one.
    if (text === undefined || !/[\r\n]/.test(text) || node.marks.some(isLiteral)) {
      out.push(node);
      continue;
    }
    if (node.marks.some((mark) => mark.type.name === "code")) {
      out.push(schema.text(text.replace(/[\r\n]+/g, " "), node.marks));
      continue;
    }
    text.split(/[ \t]*(?:\r\n|\r|\n)[ \t]*/).forEach((part, i) => {
      if (i > 0) out.push(schema.nodes.soft_break.create(null, null, node.marks));
      if (part) out.push(schema.text(part, node.marks));
    });
  }
  return out;
}

/** Inside an HTML tag, whose tags are written around it, a break is not at the edge of the block. */
function inTag(node: Node | undefined): boolean {
  return !!node?.marks.some((mark) => mark.type.name === "html_tag");
}

/** Whitespace markdown drops at the edge of a block: a soft break, spaces or tabs. */
function edgeSpace(node: Node | undefined): boolean {
  if (!node || inTag(node)) return false;
  if (node.type.name === "soft_break") return true;
  return (
    node.isText &&
    /^[ \t]*$/.test(node.text as string) &&
    node.marks.every((mark) => DELIMITED.includes(mark.type.name))
  );
}

/**
 * Whether a soft break right after `prev` would leave a blank line: `prev` ends its line (a
 * soft break, or a hard break not written as `<br>`) and no tag opens between them.
 */
function blankAfter(prev: Node | undefined, node: Node): boolean {
  const endsLine =
    prev?.type.name === "soft_break" ||
    (prev?.type.name === "hard_break" && !(prev.attrs.markup as string).startsWith("<"));
  const opensTag = node.marks.some(
    (mark) => mark.type.name === "html_tag" && !mark.isInSet(prev?.marks ?? []),
  );
  return endsLine && !opensTag;
}

/**
 * Soft breaks as markdown can write them: a line break inside code is a space; one at the edge
 * of the block (with the spaces around it) or right after the end of a line would leave a
 * blank line, so it is not written.
 */
function tidySoftBreaks(nodes: Node[]): Node[] {
  const out: Node[] = [];
  for (const node of nodes) {
    if (node.type.name !== "soft_break") out.push(node);
    else if (node.marks.some((mark) => mark.type.name === "code"))
      out.push(schema.text(" ", node.marks));
    else if (!blankAfter(out[out.length - 1], node) && !out.every(edgeSpace)) out.push(node);
  }
  while (edgeSpace(out[out.length - 1])) out.pop();
  return out;
}

/** Line breaks as markdown writes them (see `breakLines` and `tidySoftBreaks`). */
export function writtenBreaks(nodes: Node[]): Node[] {
  return tidySoftBreaks(breakLines(nodes));
}

/** `marks` with the tag mark `tag` added outside the tag marks it has. */
function outermostTag(tag: Mark, marks: readonly Mark[]): readonly Mark[] {
  const first = marks.findIndex((mark) => mark.type === tag.type);
  if (first < 0) return tag.addToSet(marks);
  return [...marks.slice(0, first), tag, ...marks.slice(first)];
}

/**
 * Inline HTML tags around text that were made as separate tags (typed or pasted) are the
 * html_tag mark the parser makes of them.
 */
function pairTags(nodes: Node[]): Node[] {
  let out = nodes;
  for (let i = 0; i < out.length; i++) {
    const node = out[i] as Node;
    const tag = node.type.name === "html_inline" ? markTag(node.attrs.html) : null;
    if (!tag) continue;
    const items = out.map((item) => ({
      html: item.type.name === "html_inline" ? (item.attrs.html as string) : null,
      text: item.isText,
    }));
    const close = closingTag(items, i, tag);
    if (close < 0) continue;
    const mark = schema.marks.html_tag.create({
      tag,
      open: node.attrs.html,
      close: (out[close] as Node).attrs.html,
    });
    // Tags already paired inside these two are nested in them.
    const inside = out.slice(i + 1, close).map((item) => item.mark(outermostTag(mark, item.marks)));
    out = [...out.slice(0, i), ...inside, ...out.slice(close + 1)];
    i--;
  }
  return out;
}

/**
 * An HTML tag mark over no text (only an image, math or a break) is its two tags as raw HTML:
 * the parser only makes a mark of tags around text. Of the formatting around them they keep a
 * link: emphasis and strikethrough show nothing on a tag, and would have to open or close
 * beside it, where a letter can keep them from it (`a~~<sub>`).
 */
function unpairTextless(nodes: Node[]): Node[] {
  const out: Node[] = [];
  let i = 0;
  while (i < nodes.length) {
    const node = nodes[i] as Node;
    const prev = out[out.length - 1];
    const mark = node.marks.find(
      (m) => m.type.name === "html_tag" && !m.isInSet(prev?.marks ?? []),
    );
    let end = i;
    while (mark && end < nodes.length && mark.isInSet((nodes[end] as Node).marks)) end++;
    if (!mark || nodes.slice(i, end).some((item) => item.isText)) {
      out.push(node);
      i++;
      continue;
    }
    const outside = node.marks.filter((m) => m.type.name === "link");
    const raw = (html: string) => schema.nodes.html_inline.create({ html }, null, outside);
    out.push(raw(mark.attrs.open));
    for (const item of nodes.slice(i, end)) out.push(item.mark(mark.removeFromSet(item.marks)));
    out.push(raw(mark.attrs.close));
    i = end;
  }
  return out;
}

/** Line breaks and HTML tags as markdown writes them (see `writtenBreaks`). */
export function writtenTags(nodes: Node[]): Node[] {
  return unpairTextless(pairTags(writtenBreaks(nodes)));
}

/**
 * Inline children of `parent` as markdown can write them: line breaks in text become soft
 * breaks (see `tidySoftBreaks`), and whitespace at the edges of emphasis and strikethrough
 * moves outside them (`**word **` is not bold in markdown, `**word** ` is). Writing and comparing
 * both go through this, so bolding "word " is not a change of content. `split`: runs also end
 * where other formatting starts or ends; comparing does this, so that it holds for any way of
 * writing.
 */
export function inlineChildren(parent: Node, split = false): Node[] {
  let nodes: Node[] = [];
  parent.forEach((child) => {
    nodes.push(child);
  });
  // Breaks are tidied before tags pair up: a break inside a tag is not at the edge of the block.
  nodes = unifyMarkup(writtenTags(nodes));
  for (const name of DELIMITED) nodes = expelMark(nodes, name, split);
  return nodes;
}
