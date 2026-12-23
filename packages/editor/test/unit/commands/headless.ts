import { history, redo, undo } from "prosemirror-history";
import type { Node } from "prosemirror-model";
import {
  type Command,
  EditorState,
  type Plugin,
  TextSelection,
  type Transaction,
} from "prosemirror-state";
import type { EditorContext } from "../../../src/context.ts";
import { loadDeferred } from "../../../src/deferred.ts";
import { parseMarkdown, serializeMarkdown } from "../../../src/markdown/index.ts";
import { externalChange } from "../../../src/session/external.ts";
import { sourceOf, sourcePlugin } from "../../../src/session/source-plugin.ts";
import { autolinkPlugin } from "../../../src/state/autolink.ts";
import { markdownInputRules } from "../../../src/state/input-rules.ts";
import { editorKeymap } from "../../../src/state/keymap.ts";

await loadDeferred();

type TextInput = (view: unknown, from: number, to: number, text: string) => boolean;
type KeyDown = (view: unknown, event: unknown) => boolean;

/**
 * The editor's state with the plugins that act on keys, typing and history, driven without a
 * view: typed text goes through the text input handlers, keys through the keymaps.
 */
export class Headless {
  state: EditorState;
  private time = 0;

  constructor(text: string) {
    const { doc, source } = parseMarkdown(text);
    const plugins: Plugin[] = [
      sourcePlugin(),
      markdownInputRules(),
      autolinkPlugin(),
      ...editorKeymap({} as EditorContext),
      history(),
    ];
    this.state = EditorState.create({ doc, plugins, source } as Parameters<
      typeof EditorState.create
    >[0]);
  }

  get doc(): Node {
    return this.state.doc;
  }

  /** Each dispatch is its own undo step, as after a pause. */
  dispatch = (tr: Transaction): void => {
    this.time += 1000;
    this.state = this.state.apply(tr.setTime(this.time));
  };

  private view() {
    const self = this;
    return {
      get state() {
        return self.state;
      },
      dispatch: self.dispatch,
      composing: false,
      endOfTextblock: () => false,
      someProp: () => undefined,
    };
  }

  type(text: string): void {
    for (const char of text) {
      const { from, to } = this.state.selection;
      const handled = this.state.plugins.some((plugin) =>
        (plugin.props.handleTextInput as TextInput | undefined)?.call(
          plugin,
          this.view(),
          from,
          to,
          char,
        ),
      );
      if (!handled) this.dispatch(this.state.tr.insertText(char, from, to));
    }
  }

  key(name: string): boolean {
    const shift = name.startsWith("Shift-");
    const key = shift ? name.slice(6) : name;
    const event = { key, shiftKey: shift, preventDefault() {} };
    return this.state.plugins.some((plugin) =>
      (plugin.props.handleKeyDown as KeyDown | undefined)?.call(plugin, this.view(), event),
    );
  }

  run(command: Command): boolean {
    return command(this.state, this.dispatch);
  }

  undo = () => this.run(undo);
  redo = () => this.run(redo);

  /** A change on disk, applied as the editor does. */
  external(text: string): void {
    const tr = externalChange(this.state, text);
    this.dispatch(tr.setMeta("addToHistory", false).setMeta("external", true));
  }

  select(from: number, to = from): void {
    this.dispatch(this.state.tr.setSelection(TextSelection.create(this.doc, from, to)));
  }

  /** Position after the first occurrence of `text`, or before it with `before`. */
  find(text: string, before = false): number {
    let found = -1;
    this.doc.descendants((node, pos) => {
      if (found >= 0) return false;
      const at = node.isText ? (node.text as string).indexOf(text) : -1;
      if (at >= 0) found = pos + at + (before ? 0 : text.length);
      return true;
    });
    if (found < 0) throw new Error(`"${text}" not found`);
    return found;
  }

  save(): string {
    return serializeMarkdown(this.doc, sourceOf(this.state));
  }
}
