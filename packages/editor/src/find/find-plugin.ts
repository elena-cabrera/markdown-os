import type { Node } from "prosemirror-model";
import { type EditorState, Plugin, PluginKey, type Transaction } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";
import { findInRange, firstMatchFrom, lower, type Match } from "./search.ts";

export interface FindPluginState {
  query: string;
  matches: Match[];
  /** Index into `matches`, -1 when there is none. */
  current: number;
  decorations: DecorationSet;
}

type FindMeta = { query: string } | { step: 1 | -1 } | { clear: true };

const key = new PluginKey<FindPluginState>("find");
const empty: FindPluginState = {
  query: "",
  matches: [],
  current: -1,
  decorations: DecorationSet.empty,
};

const matchDeco = (match: Match, current: boolean) =>
  Decoration.inline(
    match.from,
    match.to,
    { class: current ? "md-find-match is-current" : "md-find-match" },
    { current },
  );

function build(doc: Node, query: string, matches: Match[], current: number): FindPluginState {
  const decorations = DecorationSet.create(
    doc,
    matches.map((match, index) => matchDeco(match, index === current)),
  );
  return { query, matches, current, decorations };
}

function setCurrent(doc: Node, state: FindPluginState, next: number): FindPluginState {
  let { decorations } = state;
  const swap = (index: number, current: boolean) => {
    const match = state.matches[index];
    if (!match) return;
    decorations = decorations.remove(
      decorations.find(match.from, match.to, (spec) => spec.current === !current),
    );
    decorations = decorations.add(doc, [matchDeco(match, current)]);
  };
  swap(state.current, false);
  swap(next, true);
  return { ...state, current: next, decorations };
}

/** The changed span of `tr` in the new document, widened to whole textblocks. */
function changedSpan(tr: Transaction): { from: number; to: number } | null {
  let from = Number.POSITIVE_INFINITY;
  let to = Number.NEGATIVE_INFINITY;
  tr.mapping.maps.forEach((map, index) => {
    const rest = tr.mapping.slice(index + 1);
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      from = Math.min(from, rest.map(newStart, -1));
      to = Math.max(to, rest.map(newEnd, 1));
    });
  });
  if (from > to) return null;
  const $from = tr.doc.resolve(from);
  const $to = tr.doc.resolve(to);
  return {
    from: $from.parent.isTextblock ? $from.start() : from,
    to: $to.parent.isTextblock ? $to.end() : to,
  };
}

/** Update matches and decorations for an edit, searching only the edited textblocks. */
function afterEdit(tr: Transaction, prev: FindPluginState): FindPluginState {
  const span = changedSpan(tr);
  const mapped: Match[] = [];
  for (const match of prev.matches) {
    const from = tr.mapping.map(match.from, 1);
    const to = tr.mapping.map(match.to, -1);
    if (from < to) mapped.push({ from, to });
  }
  let decorations = prev.decorations.map(tr.mapping, tr.doc);
  let matches = mapped;
  if (span) {
    const fresh = findInRange(tr.doc, prev.query, span.from, span.to);
    matches = [
      ...mapped.filter((match) => match.to <= span.from),
      ...fresh,
      ...mapped.filter((match) => match.from >= span.to),
    ];
    decorations = decorations.remove(decorations.find(span.from, span.to));
    decorations = decorations.add(
      tr.doc,
      fresh.map((match) => matchDeco(match, false)),
    );
  }
  const old = prev.matches[prev.current];
  if (!old || !matches.length) return { query: prev.query, matches, current: -1, decorations };
  const oldFrom = tr.mapping.map(old.from);
  // Drop the old highlight (if it survived) and mark the match now closest to it.
  decorations = decorations.remove(
    decorations.find(oldFrom, oldFrom + old.to - old.from, (spec) => spec.current),
  );
  const next = { query: prev.query, matches, current: -1, decorations };
  return setCurrent(tr.doc, next, firstMatchFrom(matches, oldFrom));
}

export function findPlugin() {
  return new Plugin<FindPluginState>({
    key,
    state: {
      init: () => empty,
      apply(tr, prev, _old, state) {
        const meta = tr.getMeta(key) as FindMeta | undefined;
        if (meta && "clear" in meta) return empty;
        if (meta && "query" in meta) {
          const query = lower(meta.query);
          const matches = findInRange(tr.doc, query);
          return build(
            tr.doc,
            query,
            matches,
            matches.length ? firstMatchFrom(matches, state.selection.from) : -1,
          );
        }
        let next = prev.query && tr.docChanged ? afterEdit(tr, prev) : prev;
        if (meta && "step" in meta && next.matches.length) {
          const count = next.matches.length;
          next = setCurrent(tr.doc, next, (next.current + meta.step + count) % count);
        }
        return next;
      },
    },
    props: {
      decorations: (state) => key.getState(state)?.decorations,
    },
  });
}

export function findState(state: EditorState): FindPluginState {
  return key.getState(state) ?? empty;
}

export function setFind(tr: Transaction, meta: FindMeta): Transaction {
  return tr.setMeta(key, meta).setMeta("addToHistory", false);
}
