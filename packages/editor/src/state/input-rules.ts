import { InputRule, inputRules } from "prosemirror-inputrules";
import type { Attrs, MarkType, Node, NodeType } from "prosemirror-model";
import type { EditorState } from "prosemirror-state";
import { canJoin, findWrapping } from "prosemirror-transform";
import { schema } from "../schema.ts";

const { strong, em, strike, code } = schema.marks;
const { heading, blockquote, bullet_list, ordered_list, list_item, paragraph } = schema.nodes;

/**
 * `**x**`-style rules. The opening delimiter must not follow a letter, digit or another
 * delimiter character, so `snake_case`, `2*3*4` and the first `*` of `**x**` never convert.
 * The content must not start or end with a space. Formatting inside is kept.
 */
function markRule(delimiter: string, type: MarkType, attrs?: Attrs): InputRule {
  const char = delimiter[0];
  const d = delimiter.replace(/\*/g, "\\*");
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}${char}])${d}([^${char}\\s](?:[^${char}]*[^${char}\\s])?)${d}$`,
    "u",
  );
  return new InputRule(pattern, (state, match, start, end) => {
    const $start = state.doc.resolve(start);
    if ($start.parent.type.spec.code || code.isInSet($start.marks())) return null;
    const size = delimiter.length;
    // The last character of the closing delimiter is the one being typed: it is not in the document.
    const tr = state.tr.delete(end - (size - 1), end).delete(start, start + size);
    const textEnd = start + (match[1]?.length ?? 0);
    return tr.addMark(start, textEnd, type.create(attrs)).removeStoredMark(type);
  });
}

/** Block rules apply to a paragraph at the top level or in a quote, never inside a list item. */
function blockAllowed(state: EditorState, start: number): boolean {
  const $start = state.doc.resolve(start);
  if ($start.parent.type !== paragraph) return false;
  for (let depth = $start.depth - 1; depth > 0; depth--) {
    if ($start.node(depth).type === list_item) return false;
  }
  return true;
}

/** Turn the paragraph into a heading. Its inline content and formatting are kept. */
const headingRule = new InputRule(/^(#{1,6})\s$/, (state, match, start, end) => {
  if (!blockAllowed(state, start)) return null;
  return state.tr
    .delete(start, end)
    .setBlockType(start, start, heading, { level: match[1]?.length ?? 1 });
});

/** Wrap the paragraph in `type`, joining a list of the same kind right above it. */
function wrapRule(
  pattern: RegExp,
  type: NodeType,
  attrs: (match: RegExpMatchArray) => Attrs | null,
  itemAttrs?: (match: RegExpMatchArray) => Attrs,
  join?: (match: RegExpMatchArray, before: Node) => boolean,
): InputRule {
  return new InputRule(pattern, (state, match, start, end) => {
    if (!blockAllowed(state, start)) return null;
    const tr = state.tr.delete(start, end);
    const $start = tr.doc.resolve(start);
    const range = $start.blockRange();
    const wrapping = range && findWrapping(range, type, attrs(match));
    if (!range || !wrapping) return null;
    if (itemAttrs) {
      const item = wrapping.findIndex((wrapper) => wrapper.type === list_item);
      if (item >= 0) wrapping[item] = { type: list_item, attrs: itemAttrs(match) };
    }
    tr.wrap(range, wrapping);
    const before = tr.doc.resolve(start - 1).nodeBefore;
    if (before?.type === type && canJoin(tr.doc, start - 1) && (!join || join(match, before))) {
      if (type !== bullet_list || isTaskList(before) === Boolean(itemAttrs)) tr.join(start - 1);
    }
    return tr;
  });
}

function isTaskList(list: Node): boolean {
  return list.firstChild?.attrs.checked !== null;
}

const checkedFrom = (mark: string | undefined) => ({ checked: mark !== " " });

/** `[ ] ` or `[x] ` at the start of a plain list item's first paragraph makes it a task. */
const taskItemRule = new InputRule(/^\[( |x|X)\]\s$/, (state, match, start, end) => {
  const $start = state.doc.resolve(start);
  if ($start.depth < 2) return null;
  const item = $start.node(-1);
  if ($start.parent.type !== paragraph || item.type !== list_item || $start.index(-1) !== 0)
    return null;
  if (item.attrs.checked !== null) return null;
  const tr = state.tr
    .delete(start, end)
    .setNodeMarkup($start.before(-1), null, { ...item.attrs, ...checkedFrom(match[1]) });
  // A new one-item task list joins a task list right above it.
  const listPos = $start.before(-2);
  const before = tr.doc.resolve(listPos).nodeBefore;
  if ($start.node(-2).childCount === 1 && before?.type === bullet_list && isTaskList(before))
    tr.join(listPos);
  return tr;
});

export function markdownInputRules() {
  return inputRules({
    rules: [
      markRule("**", strong, { markup: "**" }),
      markRule("__", strong, { markup: "__" }),
      markRule("~~", strike, { markup: "~~" }),
      markRule("`", code),
      markRule("*", em, { markup: "*" }),
      markRule("_", em, { markup: "_" }),
      headingRule,
      taskItemRule,
      wrapRule(
        /^([-*+])\s\[( |x|X)\]\s$/,
        bullet_list,
        (match) => ({ marker: match[1] }),
        (match) => checkedFrom(match[2]),
      ),
      wrapRule(
        /^\[( |x|X)\]\s$/,
        bullet_list,
        () => null,
        (match) => checkedFrom(match[1]),
      ),
      wrapRule(/^>\s$/, blockquote, () => null),
      wrapRule(/^([-*+])\s$/, bullet_list, (match) => ({ marker: match[1] })),
      wrapRule(
        /^(\d{1,9})([.)])\s$/,
        ordered_list,
        (match) => ({ start: Number(match[1]), delim: match[2] }),
        undefined,
        (match, before) => before.childCount + before.attrs.start === Number(match[1]),
      ),
    ],
  });
}
