import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { useApp } from "./app-context.ts";
import { ArrowDownIcon, ArrowUpIcon } from "./icons.tsx";

const SEARCH_DELAY_MS = 150;

/** Find in document: case-insensitive, literal; the editor does the matching and highlighting. */
export function FindBar() {
  const { editor, editorSignals, layout, editorMount } = useApp();
  const bar = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { query, total, current } = editorSignals.find.value;

  const close = () => {
    if (timer.current) clearTimeout(timer.current);
    editor.clearFind();
    editorSignals.find.value = { query: "", total: 0, current: 0 };
    layout.findOpen.value = false;
    editor.focus();
  };

  // Layout effect: focus must move before the next keystroke, or typing right after Mod+F is lost.
  const request = layout.findRequest.value;
  useLayoutEffect(() => {
    const field = input.current;
    if (!field) return;
    field.focus();
    field.select();
    if (field.value) editor.find(field.value);
  }, [request]);

  useEffect(() => {
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!bar.current?.contains(target) && !editorMount.contains(target)) close();
    };
    document.addEventListener("pointerdown", outside, true);
    return () => document.removeEventListener("pointerdown", outside, true);
  });

  const onInput = (event: Event) => {
    const value = (event.currentTarget as HTMLInputElement).value;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => editor.find(value), SEARCH_DELAY_MS);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (timer.current) {
        clearTimeout(timer.current);
        timer.current = null;
        editor.find(input.current?.value ?? "");
      }
      editor.findStep(event.shiftKey ? -1 : 1);
    }
  };

  const count = !query ? "" : total === 0 ? "0 results" : `${current} of ${total}`;
  return (
    <div ref={bar} class="find-bar">
      <input
        ref={input}
        type="text"
        placeholder="Find..."
        aria-label="Find in document"
        autocomplete="off"
        spellcheck={false}
        onInput={onInput}
        onKeyDown={onKeyDown}
      />
      <span class="find-count" aria-live="polite">
        {count}
      </span>
      <button
        type="button"
        class="find-btn"
        data-tooltip="Previous (Shift+Enter)"
        aria-label="Previous match"
        disabled={total === 0}
        onClick={() => editor.findStep(-1)}
      >
        <ArrowUpIcon />
      </button>
      <button
        type="button"
        class="find-btn"
        data-tooltip="Next (Enter)"
        aria-label="Next match"
        disabled={total === 0}
        onClick={() => editor.findStep(1)}
      >
        <ArrowDownIcon />
      </button>
      <button
        type="button"
        class="find-btn"
        data-tooltip="Close (Esc)"
        aria-label="Close find"
        onClick={close}
      >
        ✕
      </button>
    </div>
  );
}
