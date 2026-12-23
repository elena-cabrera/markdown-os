import { dropCursor } from "prosemirror-dropcursor";
import { gapCursor } from "prosemirror-gapcursor";
import { history } from "prosemirror-history";
import type { Plugin } from "prosemirror-state";
import { clipboardPlugin } from "../clipboard/clipboard.ts";
import type { EditorContext } from "../context.ts";
import { findPlugin } from "../find/find-plugin.ts";
import { sourcePlugin } from "../session/source-plugin.ts";
import { skipsOffscreenBlocks } from "../ui/engine.ts";
import { caretBlockPlugin } from "../view/caret-block.ts";
import { codeHighlightPlugin } from "../view/code-highlight.ts";
import { deferredLayoutPlugin } from "../view/deferred-layout.ts";
import { gapHandlesPlugin } from "../view/gap-handles.ts";
import { linksPlugin } from "../view/links.ts";
import { autolinkPlugin } from "./autolink.ts";
import { blocksPlugin } from "./blocks-plugin.ts";
import { markdownInputRules } from "./input-rules.ts";
import { editorKeymap } from "./keymap.ts";

export interface PluginOptions {
  context: EditorContext;
  /** Positioned ancestor of the document, for controls drawn over it. */
  layer: HTMLElement;
  /** The element that scrolls the document. */
  scroller: HTMLElement;
  /** Table support, once loaded (`loadTablePlugins`). */
  tables: Plugin[];
  scrollToAnchor: (slug: string) => void;
}

/** One plugin list for every session, so switching sessions keeps the plugin views. */
export function editorPlugins({
  context,
  layer,
  scroller,
  tables,
  scrollToAnchor,
}: PluginOptions): Plugin[] {
  return [
    sourcePlugin(),
    markdownInputRules(),
    autolinkPlugin(),
    ...tables,
    ...editorKeymap(context),
    blocksPlugin(),
    history(),
    dropCursor({ color: "var(--accent)", width: 2 }),
    gapCursor(),
    clipboardPlugin(context),
    linksPlugin(context, scrollToAnchor),
    caretBlockPlugin(),
    codeHighlightPlugin(),
    findPlugin(),
    gapHandlesPlugin(layer),
    ...(skipsOffscreenBlocks ? [] : [deferredLayoutPlugin(scroller)]),
  ];
}
