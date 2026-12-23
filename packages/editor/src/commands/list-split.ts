import type { Node } from "prosemirror-model";
import type { Command, EditorState, Transaction } from "prosemirror-state";
import { schema } from "../schema.ts";

const { list_item, ordered_list } = schema.nodes;

/** Whether a node other than the one at `except` carries `sid` in `[from, to)`. */
function sidElsewhere(doc: Node, from: number, to: number, sid: number, except: number): boolean {
  let found = false;
  doc.nodesBetween(from, to, (node, pos) => {
    if (found || node.isTextblock) return false;
    if (pos !== except && node.attrs.sid === sid) found = true;
    return !found;
  });
  return found;
}

/**
 * After `tr` lifted the selected items out of their list, the items that followed them may sit
 * in a list split off the original: it goes on numbering where they were, and it is a new block,
 * not a second holder of the original's source.
 */
function renumberRest(state: EditorState, tr: Transaction): Transaction {
  const { $from, $to } = state.selection;
  const range = $from.blockRange($to, (node) => node.firstChild?.type === list_item);
  if (!range || range.depth === 0 || range.endIndex >= range.parent.childCount) return tr;
  const list = range.parent;
  const listPos = $from.before(range.depth);
  const next = tr.mapping.map($from.posAtIndex(range.endIndex, range.depth), 1);
  const $next = tr.doc.resolve(next);
  const rest = $next.parent;
  if (rest.type !== list.type || $next.depth === 0) return tr;
  const restPos = $next.before();
  const attrs = { ...rest.attrs };
  // After the lifted item's paragraph, a list not starting at 1 would make a tight list loose.
  const tightItem = $next.node(-1).type === list_item && $next.node(-2).attrs.tight;
  if (rest.type === ordered_list)
    attrs.start = tightItem ? 1 : list.attrs.start + range.endIndex - $next.index();
  const sid = list.attrs.sid as number | null;
  const from = tr.mapping.map(listPos, -1);
  const to = tr.mapping.map(listPos + list.nodeSize, 1);
  if (sid !== null && rest.attrs.sid === sid && sidElsewhere(tr.doc, from, to, sid, restPos))
    attrs.sid = null;
  if (attrs.start !== rest.attrs.start || attrs.sid !== rest.attrs.sid)
    tr.setNodeMarkup(restPos, null, attrs);
  return tr;
}

/** `command`, a lift of list items, with the items after the lifted ones keeping their numbers. */
export function keepNumbering(command: Command): Command {
  return (state, dispatch, view) =>
    command(state, dispatch && ((tr) => dispatch(renumberRest(state, tr))), view);
}
