import { signal } from "@preact/signals";
import { afterEach, expect, it, vi } from "vitest";
import { describeTarget } from "../../src/platform/desktop/context-menu.ts";
import { undoTracker } from "../../src/platform/desktop/undo-state.ts";
import type { Platform, UndoState } from "../../src/platform/types.ts";
import type { EditorSignals } from "../../src/state/editor-signals.ts";
import { reportUndoState } from "../../src/ui/undo-state.ts";

const UNDO_ONLY: UndoState = { canUndo: true, canRedo: false };
const NEITHER: UndoState = { canUndo: false, canRedo: false };
const FIELD: UndoState = { canUndo: false, canRedo: true };

afterEach(() => {
  document.body.replaceChildren();
});

function element<K extends keyof HTMLElementTagNameMap>(tag: K, props: object = {}) {
  const node = Object.assign(document.createElement(tag), props);
  document.body.append(node);
  return node;
}

it("asks the editor about Undo in the editor, and the field in a text field", () => {
  const editor = element("div", { contentEditable: "true", textContent: "text" });
  const input = element("input", { value: "typed" });
  const readOnly = element("input", { value: "fixed", readOnly: true });
  const plain = element("p", { textContent: "plain" });
  const describe = (target: Element) =>
    describeTarget(
      target,
      window.getSelection(),
      () => UNDO_ONLY,
      () => FIELD,
    );
  expect(describe(editor)).toEqual({ editable: true, selection: false, ...UNDO_ONLY });
  expect(describe(input)).toEqual({ editable: true, selection: false, ...FIELD });
  expect(describe(readOnly)).toEqual({ editable: false, selection: false, ...NEITHER });
  expect(describe(plain)).toEqual({ editable: false, selection: false, ...NEITHER });
});

it("sends the editor's state when it changes, and the field's while a field has focus", async () => {
  const sent: UndoState[] = [];
  const tracker = undoTracker((state) => sent.push(state));
  tracker.editorChanged(UNDO_ONLY);
  tracker.editorChanged(UNDO_ONLY);
  expect(sent).toEqual([UNDO_ONLY]);
  const input = element("input");
  input.focus();
  expect(sent.at(-1)).toEqual({
    canUndo: document.queryCommandEnabled("undo"),
    canRedo: document.queryCommandEnabled("redo"),
  });
  input.blur();
  await vi.waitFor(() => expect(sent.at(-1)).toEqual(UNDO_ONLY));
});

it("reports the editor's Undo and Redo only when they change", () => {
  const active = signal({ ...NEITHER, bold: false });
  const reported: UndoState[] = [];
  const platform = {
    undoState: (state: UndoState) => void reported.push(state),
  } as unknown as Platform;
  const editorSignals = { active } as unknown as EditorSignals;
  const controller = new AbortController();
  reportUndoState({ platform, editorSignals }, controller.signal);
  active.value = { ...NEITHER, bold: true };
  active.value = { ...UNDO_ONLY, bold: true };
  active.value = { ...UNDO_ONLY, bold: false };
  controller.abort();
  active.value = { ...NEITHER, bold: false };
  expect(reported).toEqual([NEITHER, UNDO_ONLY]);
});
