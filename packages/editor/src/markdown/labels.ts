/** Link and footnote definitions, and the text whose meaning depends on them. */
import type { Node } from "prosemirror-model";
import { md } from "./md.ts";
import type { ParseEnv } from "./source.ts";

/** Link reference definitions and footnote labels of `doc`, and the source they come from. */
export function definitions(doc: Node): { env: ParseEnv; key: string } {
  const sources: string[] = [];
  const collect = (parent: Node): void => {
    parent.forEach((child) => {
      if (child.type.name === "source_block") sources.push(child.attrs.source);
      else if (!child.isTextblock && !child.isAtom) collect(child);
    });
  };
  collect(doc);
  const key = sources.join("\n\n");
  // Saves in a row mostly find the definitions they found last time.
  if (last?.key === key) return last;
  const env: ParseEnv = {};
  if (sources.length) md.parse(key, env);
  env.labels = definedLabels(sources, env);
  last = { env, key };
  return last;
}

let last: { env: ParseEnv; key: string } | null = null;

const LABEL = /^[ \t]*\[((?:\\.|[^\\[\]^])(?:\\.|[^\\[\]])*)\]:/;

/** For each destination and title only one link label stands for, that label as written. */
function definedLabels(sources: readonly string[], env: ParseEnv): Map<string, string> {
  const labels = new Map<string, string>();
  const shared = new Set<string>();
  for (const source of sources) {
    const label = LABEL.exec(source)?.[1];
    const target = label && env.references?.[md.utils.normalizeReference(label)];
    if (!label || !target) continue;
    const key = `${target.href}\n${target.title ?? ""}`;
    if (labels.has(key) && labels.get(key) !== label) shared.add(key);
    else labels.set(key, label);
  }
  for (const key of shared) labels.delete(key);
  return labels;
}

/** Reference and footnote labels defined differently (or only) in one of two environments. */
export function changedLabels(before: ParseEnv, after: ParseEnv): Set<string> {
  const labels = new Set<string>();
  const a = before.references ?? {};
  const b = after.references ?? {};
  for (const label of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (a[label]?.href !== b[label]?.href || a[label]?.title !== b[label]?.title) labels.add(label);
  }
  const notesBefore = before.footnotes ?? new Set<string>();
  const notesAfter = after.footnotes ?? new Set<string>();
  for (const label of notesBefore) if (!notesAfter.has(label)) labels.add(`^${label}`);
  for (const label of notesAfter) if (!notesBefore.has(label)) labels.add(`^${label}`);
  return labels;
}

/**
 * Whether `node` has text whose meaning depends on one of `labels`: a reference link, image or
 * footnote using it, or brackets around it that a new definition turns into a link.
 */
export function usesLabel(node: Node, labels: Set<string>): boolean {
  const normalize = (label: string) => md.utils.normalizeReference(label);
  const refers = (inline: Node): boolean => {
    if (inline.type.name === "footnote_ref") return labels.has(`^${inline.attrs.label}`);
    // An image can use one label and the link around it another.
    if (inline.attrs.kind === "ref" && labels.has(normalize(inline.attrs.ref || inline.attrs.alt)))
      return true;
    const link = inline.marks.find((mark) => mark.attrs.kind === "ref");
    return !!link && labels.has(normalize(link.attrs.ref || inline.textContent));
  };
  // A link label is the text between brackets, with no bracket inside it.
  const bracketed = (text: string): boolean => {
    for (const [, inside] of text.matchAll(/\[([^[\]]*)\]/g)) {
      if (labels.has(inside as string) || labels.has(normalize(inside as string))) return true;
    }
    return false;
  };
  const textblock = (block: Node): boolean =>
    bracketed(block.textContent) || block.content.content.some(refers);
  if (node.isTextblock) return textblock(node);
  let found = false;
  node.descendants((child) => {
    if (child.isTextblock && !found) found = textblock(child);
    return !found && !child.isTextblock;
  });
  return found;
}
