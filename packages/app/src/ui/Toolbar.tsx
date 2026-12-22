import type { ActiveState, EditorCommand } from "@markdown-os/editor";
import { useSignal } from "@preact/signals";
import type { JSX } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { useApp } from "./app-context.ts";
import {
  BoldIcon,
  BulletListIcon,
  Chevron,
  CodeIcon,
  DividerIcon,
  H1Icon,
  H2Icon,
  H3Icon,
  ImageIcon,
  ItalicIcon,
  LinkIcon,
  MathIcon,
  MermaidIcon,
  OrderedListIcon,
  QuoteIcon,
  RemoveFormatIcon,
  StrikeIcon,
  TableIcon,
  TaskListIcon,
  TextFormatIcon,
} from "./icons.tsx";

interface Tool {
  command: EditorCommand;
  /** "Label (Keys)"; the tooltip shows the keys as chips. */
  title: string;
  icon: () => JSX.Element;
  pressed?: (state: ActiveState) => boolean;
}

const HEADINGS: Tool[] = [
  { command: "h1", title: "Heading 1 (Mod+Alt+1)", icon: H1Icon, pressed: (s) => s.heading === 1 },
  { command: "h2", title: "Heading 2 (Mod+Alt+2)", icon: H2Icon, pressed: (s) => s.heading === 2 },
  { command: "h3", title: "Heading 3 (Mod+Alt+3)", icon: H3Icon, pressed: (s) => s.heading === 3 },
  { command: "removeFormat", title: "Remove formatting", icon: RemoveFormatIcon },
];

const INSERT: Tool[] = [
  { command: "image", title: "Insert image", icon: ImageIcon },
  { command: "mermaid", title: "Insert Mermaid diagram", icon: MermaidIcon },
];

const MARKS_BEFORE_MENU: Tool[] = [
  { command: "bold", title: "Bold (Mod+B)", icon: BoldIcon, pressed: (s) => s.bold },
  { command: "italic", title: "Italic (Mod+I)", icon: ItalicIcon, pressed: (s) => s.italic },
  {
    command: "strike",
    title: "Strikethrough (Mod+Shift+X)",
    icon: StrikeIcon,
    pressed: (s) => s.strike,
  },
];

const LINK: Tool = {
  command: "link",
  title: "Link (Mod+K)",
  icon: LinkIcon,
  pressed: (s) => s.link,
};

const BLOCKS: Tool[] = [
  { command: "blockquote", title: "Block quote", icon: QuoteIcon, pressed: (s) => s.blockquote },
  { command: "code", title: "Code (Mod+E)", icon: CodeIcon, pressed: (s) => s.code },
  { command: "math", title: "Math equation", icon: MathIcon },
  {
    command: "bulletList",
    title: "Bulleted list (Mod+Shift+8)",
    icon: BulletListIcon,
    pressed: (s) => s.bulletList,
  },
  {
    command: "orderedList",
    title: "Numbered list (Mod+Shift+7)",
    icon: OrderedListIcon,
    pressed: (s) => s.orderedList,
  },
  { command: "taskList", title: "Checklist", icon: TaskListIcon, pressed: (s) => s.taskList },
];

const OBJECTS: Tool[] = [
  { command: "table", title: "Insert table", icon: TableIcon },
  { command: "horizontalRule", title: "Insert divider", icon: DividerIcon },
];

function plainLabel(title: string): string {
  return title.replace(/\s*\(.*\)$/, "");
}

/** Buttons never take focus from the document, so the selection survives the click. */
const keepSelection = (event: MouseEvent) => event.preventDefault();

/** Floating formatting toolbar at the bottom of the document. */
export function Toolbar() {
  const { editor, editorSignals } = useApp();
  const state = editorSignals.active.value;
  const button = (tool: Tool, className = "tool") => (
    <button
      key={tool.command}
      type="button"
      class={className}
      data-command={tool.command}
      data-tooltip={tool.title}
      aria-label={plainLabel(tool.title)}
      aria-pressed={tool.pressed ? tool.pressed(state) : undefined}
      onMouseDown={keepSelection}
      onClick={() => editor.run(tool.command)}
    >
      <tool.icon />
    </button>
  );

  return (
    <div class="toolbar" role="toolbar" aria-label="Formatting toolbar">
      <div class="toolbar-group">{INSERT.map((tool) => button(tool))}</div>
      <div class="toolbar-divider" aria-hidden="true" />
      <div class="toolbar-group">
        {MARKS_BEFORE_MENU.map((tool) => button(tool))}
        <TextFormatMenu renderItem={(tool) => button(tool)} active={state.heading > 0} />
        {button(LINK)}
      </div>
      <div class="toolbar-divider" aria-hidden="true" />
      <div class="toolbar-group">{BLOCKS.map((tool) => button(tool))}</div>
      <div class="toolbar-divider" aria-hidden="true" />
      <div class="toolbar-group">{OBJECTS.map((tool) => button(tool))}</div>
    </div>
  );
}

function TextFormatMenu({
  renderItem,
  active,
}: {
  renderItem: (tool: Tool) => JSX.Element;
  active: boolean;
}) {
  const open = useSignal(false);
  const anchor = useRef<HTMLDivElement>(null);

  // A layout effect, so Esc pressed right after the click already finds the listener.
  useLayoutEffect(() => {
    if (!open.value) return;
    const outside = (event: Event) => {
      if (!anchor.current?.contains(event.target as Node)) open.value = false;
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") open.value = false;
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", onEscape);
    };
  }, [open.value]);

  return (
    <div class="menu-anchor" ref={anchor}>
      <button
        type="button"
        class="tool tool-dropdown"
        data-tooltip="Text formatting"
        aria-label="Text formatting"
        aria-haspopup="menu"
        aria-expanded={open.value}
        aria-pressed={active}
        onMouseDown={keepSelection}
        onClick={() => {
          open.value = !open.value;
        }}
      >
        <TextFormatIcon />
        <Chevron />
      </button>
      {open.value && (
        // Choosing an item closes the menu; the click itself bubbles from the item's button.
        // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard activation reaches the inner buttons.
        <div
          class="tool-submenu"
          role="menu"
          aria-label="Text formatting options"
          onClick={() => {
            open.value = false;
          }}
        >
          {HEADINGS.map(renderItem)}
        </div>
      )}
    </div>
  );
}
