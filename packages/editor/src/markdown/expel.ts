import type { Mark, Node } from "prosemirror-model";
import { schema } from "../schema.ts";

/** Marks written as `*`, `**` or `~~`, which cannot open after or close before whitespace. */
const DELIMITED = ["strike", "strong", "em"];

function strip(node: Node, from: number, to: number, mark: Mark): Node {
  return (node.isText ? node.cut(from, to) : node).mark(mark.removeFromSet(node.marks));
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

function expelMark(nodes: Node[], name: string): Node[] {
  const out: Node[] = [];
  let i = 0;
  while (i < nodes.length) {
    const mark = (nodes[i] as Node).marks.find((m) => m.type.name === name);
    if (!mark) {
      out.push(nodes[i] as Node);
      i++;
      continue;
    }
    let end = i;
    while (end < nodes.length && mark.isInSet((nodes[end] as Node).marks)) end++;
    out.push(...trimRun(nodes.slice(i, end), mark));
    i = end;
  }
  return out;
}

/**
 * Line breaks typed into text (a code block joined into a paragraph) are soft breaks, with the
 * whitespace around them, which markdown drops. Inside a code span a line break is a space.
 */
function breakLines(nodes: Node[]): Node[] {
  const out: Node[] = [];
  for (const node of nodes) {
    const text = node.text;
    if (text === undefined || !text.includes("\n")) {
      out.push(node);
      continue;
    }
    if (node.marks.some((mark) => mark.type.name === "code")) {
      out.push(schema.text(text.replace(/\n+/g, " "), node.marks));
      continue;
    }
    text.split(/[ \t]*\n\s*/).forEach((part, i) => {
      if (i > 0) out.push(schema.nodes.soft_break.create(null, null, node.marks));
      if (part) out.push(schema.text(part, node.marks));
    });
  }
  return out;
}

/**
 * Soft breaks as markdown can write them: a line break inside code is a space; one at the edge
 * of the block or right after another break would leave a blank line, so it is not written.
 */
function tidySoftBreaks(nodes: Node[]): Node[] {
  const out: Node[] = [];
  for (const node of nodes) {
    if (node.type.name !== "soft_break") out.push(node);
    else if (node.marks.some((mark) => mark.type.name === "code"))
      out.push(schema.text(" ", node.marks));
    else if (out.length && !isBreak(out[out.length - 1])) out.push(node);
  }
  while (out[out.length - 1]?.type.name === "soft_break") out.pop();
  return out;
}

/**
 * Inline children of `parent` as markdown can write them: line breaks in text become soft
 * breaks (see `tidySoftBreaks`), and whitespace at the edges of emphasis and strikethrough
 * moves outside them (`**word **` is not bold in markdown, `**word** ` is). Writing and comparing both go
 * through this, so bolding "word " is not a change of content.
 */
export function inlineChildren(parent: Node): Node[] {
  let nodes: Node[] = [];
  parent.forEach((child) => {
    nodes.push(child);
  });
  nodes = unifyMarkup(tidySoftBreaks(breakLines(nodes)));
  for (const name of DELIMITED) nodes = expelMark(nodes, name);
  return nodes;
}
