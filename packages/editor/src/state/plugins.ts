import { dropCursor } from "prosemirror-dropcursor";
import { gapCursor } from "prosemirror-gapcursor";
import { history } from "prosemirror-history";
import type { Plugin } from "prosemirror-state";
import { tableEditing } from "prosemirror-tables";
import { clipboardPlugin } from "../clipboard/clipboard.ts";
import type { EditorContext } from "../context.ts";
import { findPlugin } from "../find/find-plugin.ts";
import { sourcePlugin } from "../session/source-plugin.ts";
import { tableControlsPlugin } from "../tables/table-controls.ts";
import { caretBlockPlugin } from "../view/caret-block.ts";
import { codeHighlightPlugin } from "../view/code-highlight.ts";
import { gapHandlesPlugin } from "../view/gap-handles.ts";
import { linksPlugin } from "../view/links.ts";
import { blocksPlugin } from "./blocks-plugin.ts";
import { markdownInputRules } from "./input-rules.ts";
import { editorKeymap } from "./keymap.ts";

export interface PluginOptions {
  context: EditorContext;
  /** The scroll container. */
  scroller: HTMLElement;
  /** Positioned element that holds the table controls. */
  overlay: HTMLElement;
  scrollToAnchor: (slug: string) => void;
}

/** One plugin list for every session, so switching sessions keeps the plugin views. */
export function editorPlugins({
  context,
  scroller,
  overlay,
  scrollToAnchor,
}: PluginOptions): Plugin[] {
  return [
    sourcePlugin(),
    markdownInputRules(),
    tableEditing({ allowTableNodeSelection: true }),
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
    gapHandlesPlugin(scroller),
    tableControlsPlugin(overlay),
  ];
}
