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
  const env: ParseEnv = {};
  const key = sources.join("\n\n");
  if (sources.length) md.parse(key, env);
  return { env, key };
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
  const textblock = (block: Node): boolean => {
    const text = normalize(block.textContent);
    return (
      [...labels].some((label) => text.includes(label.replace(/^\^/, ""))) ||
      block.content.content.some(refers)
    );
  };
  if (node.isTextblock) return textblock(node);
  let found = false;
  node.descendants((child) => {
    if (child.isTextblock && !found) found = textblock(child);
    return !found && !child.isTextblock;
  });
  return found;
}
