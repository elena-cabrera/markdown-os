import { DOMParser, type Node } from "prosemirror-model";
import { EditorState, type Transaction } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { activeState, sameActive } from "./commands/active.ts";
import { runCommand } from "./commands/run.ts";
import { createContext } from "./context.ts";
import { loadDeferred } from "./deferred.ts";
import { findState, setFind } from "./find/find-plugin.ts";
import { PropertiesPanel } from "./frontmatter/panel.ts";
import { parseMarkdown } from "./markdown/index.ts";
import { collectHeadings, sameOutline, touchesHeadings } from "./outline/headings.ts";
import { schema } from "./schema.ts";
import { loadSerializer } from "./serializer.ts";
import { externalChange } from "./session/external.ts";
import { sourceOf } from "./session/source-plugin.ts";
import { editorPlugins, type PluginOptions } from "./state/plugins.ts";
import { hasTable, loadTablePlugins } from "./tables/table-support.ts";
import type {
  ActiveState,
  DocSession,
  EditorEvents,
  EditorOptions,
  FindState,
  HeadingInfo,
  MarkdownEditor,
} from "./types.ts";
import { h } from "./ui/dom.ts";
import { skipsOffscreenBlocks } from "./ui/engine.ts";
import { deferLayoutFrom } from "./view/deferred-layout.ts";
import { domParser } from "./view/dom-parser.ts";
import { nodeViews } from "./view/node-views.ts";
import { scrollToPos, topOf } from "./view/scroll.ts";
import { Visibility } from "./view/visibility.ts";

const outlineDelay = 250;

type Listeners = { [K in keyof EditorEvents]: Set<EditorEvents[K]> };

/** Where the top of the viewport was in a session, to come back to the same text. */
interface Anchor {
  pos: number;
  offset: number;
}

export function createEditor({ mount, host, theme }: EditorOptions): MarkdownEditor {
  const listeners: Listeners = {
    change: new Set(),
    active: new Set(),
    headings: new Set(),
    find: new Set(),
  };
  const emit = <K extends keyof EditorEvents>(event: K, ...args: Parameters<EditorEvents[K]>) => {
    for (const listener of listeners[event]) (listener as (...a: typeof args) => void)(...args);
  };

  const root = h("div", {
    class: skipsOffscreenBlocks ? "md-editor md-skip-offscreen" : "md-editor",
    "data-theme": theme,
    hidden: true,
  });
  const visibility = new Visibility(mount);
  const context = createContext(host, mount, visibility, theme);
  const panel = new PropertiesPanel(() => view, context);
  const anchors = new WeakMap<DocSession, Anchor>();
  root.append(panel.dom);
  mount.append(root);

  let current: DocSession | null = null;
  let nextId = 1;
  let lastActive: ActiveState | null = null;
  let lastFind: FindState = { query: "", total: 0, current: 0 };
  let outline: { doc: Node; headings: HeadingInfo[] } | null = null;
  let emittedOutline: HeadingInfo[] | null = null;
  let outlineTimer: ReturnType<typeof setTimeout> | undefined;

  const pluginOptions: PluginOptions = {
    context,
    layer: root,
    scroller: mount,
    tables: [],
    scrollToAnchor: (slug) => {
      const heading = headings().find((item) => item.slug === slug);
      if (heading) scrollToHeading(heading);
    },
  };
  let plugins = editorPlugins(pluginOptions);
  const blank = EditorState.create({ schema, plugins });
  let tablesLoading: Promise<void> | null = null;

  /** Table support loads on first use; every session picks it up when it is next shown. */
  function loadTables(): Promise<void> {
    tablesLoading ??= loadTablePlugins().then((tablePlugins) => {
      if (view.isDestroyed) return;
      pluginOptions.tables = tablePlugins(root);
      plugins = editorPlugins(pluginOptions);
      if (!current) return;
      current.state = withPlugins(view.state);
      view.updateState(current.state);
    });
    return tablesLoading;
  }

  function withPlugins(state: EditorState): EditorState {
    return state.plugins.length === plugins.length ? state : state.reconfigure({ plugins });
  }

  const view: EditorView = new EditorView(root, {
    state: blank,
    nodeViews: nodeViews(context),
    domParser: domParser(() => view),
    clipboardParser: DOMParser.fromSchema(schema),
    attributes: { class: "md-doc", "aria-label": "Document" },
    dispatchTransaction(tr) {
      const state = view.state.apply(tr);
      view.updateState(state);
      if (current) current.state = state;
      afterUpdate(tr);
    },
  });
  visibility.attach(view.dom);

  function headings(): HeadingInfo[] {
    const doc = view.state.doc;
    if (outline?.doc !== doc) outline = { doc, headings: collectHeadings(doc) };
    return outline.headings;
  }

  function emitOutline() {
    clearTimeout(outlineTimer);
    const next = current ? headings() : [];
    if (emittedOutline && sameOutline(emittedOutline, next)) return;
    emittedOutline = next;
    emit("headings", next);
  }

  function findSnapshot(): FindState {
    const state = findState(view.state);
    return { query: state.query, total: state.matches.length, current: state.current + 1 };
  }

  function emitState() {
    panel.update(view.state.doc.attrs.frontmatter);
    const active = activeState(view.state);
    if (!sameActive(lastActive, active)) {
      lastActive = active;
      emit("active", active);
    }
    const find = findSnapshot();
    if (
      find.total !== lastFind.total ||
      find.current !== lastFind.current ||
      find.query !== lastFind.query
    ) {
      lastFind = find;
      emit("find", find);
    }
  }

  function afterUpdate(tr: Transaction) {
    if (!current) return;
    emitState();
    if (!tr.docChanged) return;
    if (!tr.getMeta("external")) emit("change", current);
    if (touchesHeadings(tr)) {
      clearTimeout(outlineTimer);
      outlineTimer = setTimeout(emitOutline, outlineDelay);
    }
  }

  function topAnchor(): Anchor | null {
    const box = mount.getBoundingClientRect();
    const dom = view.dom.getBoundingClientRect();
    const hit = view.posAtCoords({
      left: dom.left + dom.width / 2,
      top: Math.max(box.top, dom.top) + 1,
    });
    const top = hit && topOf(view, hit.pos);
    return hit && top !== null ? { pos: hit.pos, offset: top - box.top } : null;
  }

  function scrollToCurrentMatch() {
    const state = findState(view.state);
    const match = state.matches[state.current];
    if (match) scrollToPos(view, mount, match.from, { center: true });
  }

  function scrollToHeading(heading: HeadingInfo) {
    const list = headings();
    const target =
      list.find((item) => item.slug === heading.slug) ??
      list.find((item) => item.pos === heading.pos);
    if (target) scrollToPos(view, mount, target.pos, { smooth: true });
  }

  /**
   * Takes the caret out of the document about to go. WebKit goes on painting it where it was,
   * at the size of its old paragraph, over whatever document comes next. An editor that keeps the
   * focus gets the next document's caret from `updateState`; a hidden one gives the focus up.
   */
  function dropCaret(hiding: boolean) {
    const selection = view.dom.ownerDocument.getSelection();
    if (selection?.focusNode && view.dom.contains(selection.focusNode)) selection.removeAllRanges();
    if (hiding) view.dom.blur();
  }

  function show(session: DocSession | null) {
    if (session === current) return;
    dropCaret(!session);
    if (current) {
      current.state = view.state;
      current.scrollTop = mount.scrollTop;
      const anchor = topAnchor();
      if (anchor) anchors.set(current, anchor);
    }
    current = session;
    lastActive = null;
    root.hidden = !session;
    const anchor = session && anchors.get(session);
    if (session) session.state = deferLayoutFrom(withPlugins(session.state), anchor?.pos ?? 0);
    view.updateState(session ? session.state : blank);
    if (session) {
      if (!tablesLoading && hasTable(session.state.doc)) void loadTables();
      // Not needed to show it, but a copy right away should already give markdown.
      void loadSerializer();
      void loadDeferred();
      mount.scrollTop = session.scrollTop;
      if (anchor && anchor.pos <= session.state.doc.content.size) {
        scrollToPos(view, mount, anchor.pos, { offset: anchor.offset });
      }
      emitState();
    }
    emittedOutline = null;
    emitOutline();
  }

  const editor: MarkdownEditor = {
    createSession(text) {
      const { doc, source } = parseMarkdown(text);
      const state = EditorState.create({ doc, plugins, source } as Parameters<
        typeof EditorState.create
      >[0]);
      return { id: nextId++, state, scrollTop: 0 };
    },
    show,
    get session() {
      return current;
    },
    async markdown(session) {
      const state = session === current ? view.state : session.state;
      const { serializeMarkdown } = await loadSerializer();
      return serializeMarkdown(state.doc, sourceOf(state));
    },
    applyExternal(session, text) {
      const state = session === current ? view.state : session.state;
      const tr = externalChange(state, text);
      tr.setMeta("addToHistory", false).setMeta("external", true);
      if (session === current) view.dispatch(tr);
      else session.state = state.apply(tr);
    },
    run(command) {
      if (!current) return;
      runCommand(view, context, command);
      if (command === "table") void loadTables();
    },
    headings: () => (current ? headings() : []),
    scrollToHeading,
    headingAtScroll() {
      const list = current ? headings() : [];
      if (!list.length) return -1;
      const box = mount.getBoundingClientRect();
      const dom = view.dom.getBoundingClientRect();
      const hit = view.posAtCoords({ left: dom.left + dom.width / 2, top: box.top + 100 });
      if (!hit) return -1;
      let low = 0;
      let high = list.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if ((list[mid]?.pos ?? 0) <= hit.pos) low = mid + 1;
        else high = mid;
      }
      return low - 1;
    },
    find(query) {
      if (!current) return lastFind;
      view.dispatch(setFind(view.state.tr, { query }));
      scrollToCurrentMatch();
      return findSnapshot();
    },
    findStep(direction) {
      if (!current) return lastFind;
      view.dispatch(setFind(view.state.tr, { step: direction }));
      scrollToCurrentMatch();
      return findSnapshot();
    },
    clearFind() {
      if (current) view.dispatch(setFind(view.state.tr, { clear: true }));
    },
    setTheme(next) {
      root.dataset.theme = next;
      context.setTheme(next);
    },
    focus: () => view.focus(),
    on(event, listener) {
      listeners[event].add(listener as never);
      return () => listeners[event].delete(listener as never);
    },
    async renderForPrint(session) {
      const doc = (session === current ? view.state : session.state).doc;
      const { renderForPrint } = await import("./print.ts");
      return renderForPrint(doc, host);
    },
    async preload() {
      await Promise.all([loadTables(), loadSerializer(), loadDeferred(), import("./print.ts")]);
    },
    destroy() {
      clearTimeout(outlineTimer);
      view.destroy();
      visibility.destroy();
      root.remove();
    },
  };
  return editor;
}
