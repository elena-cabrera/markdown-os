import { isHistoryTransaction } from "prosemirror-history";
import type { EditorState, Transaction } from "prosemirror-state";
import { ReplaceAroundStep, ReplaceStep } from "prosemirror-transform";
import { atCaret } from "../state/autolink.ts";
import { relinkBareAddresses } from "./bare-links.ts";

type Range = [from: number, to: number];

/** The ranges of `tr.doc` where text was replaced (not where marks changed). */
function changedRanges(tr: Transaction): Range[] {
  const ranges: Range[] = [];
  tr.steps.forEach((step, i) => {
    if (!(step instanceof ReplaceStep || step instanceof ReplaceAroundStep)) return;
    const after = tr.mapping.slice(i + 1);
    step.getMap().forEach((_oldFrom, _oldTo, from, to) => {
      ranges.push([after.map(from, -1), after.map(to, 1)]);
    });
  });
  return ranges;
}

/** Edits by the user, as opposed to undo, redo, the disk or the editor's own fixes. */
function byUser(tr: Transaction): boolean {
  return (
    tr.docChanged &&
    !isHistoryTransaction(tr) &&
    !tr.getMeta("external") &&
    tr.getMeta("addToHistory") !== false
  );
}

/**
 * The transaction that gives the words the user just edited in `trs` the bare address links
 * reading them gives, or null when they have them. `atCaret` asks for the words at the caret.
 */
export function bareLinks(trs: readonly Transaction[], state: EditorState): Transaction | null {
  const ranges: Range[] = [];
  trs.forEach((tr, i) => {
    if (tr.getMeta(atCaret)) ranges.push([state.selection.from, state.selection.to]);
    if (!byUser(tr)) return;
    const later = trs.slice(i + 1);
    for (let [from, to] of changedRanges(tr)) {
      for (const next of later) [from, to] = [next.mapping.map(from, -1), next.mapping.map(to, 1)];
      ranges.push([from, to]);
    }
  });
  const tr = state.tr;
  for (const [from, to] of ranges) relinkBareAddresses(tr, from, to);
  if (!tr.steps.length) return null;
  // A step forgets the marks set for the next typed text (an input rule that closed `_em_`).
  if (state.storedMarks) tr.setStoredMarks(state.storedMarks);
  return tr;
}
