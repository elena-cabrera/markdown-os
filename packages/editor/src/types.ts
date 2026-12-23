import type { EditorState } from "prosemirror-state";

export type ThemeId = "light" | "dark" | "dracula" | "nord-light" | "nord-dark" | "lofi";

export interface FormField {
  name: string;
  label: string;
  value?: string;
  placeholder?: string;
  multiline?: boolean;
}

export interface FormDialog {
  title: string;
  message?: string;
  fields: FormField[];
  submitLabel: string;
}

/** What the editor needs from the application around it. */
export interface EditorHost {
  /** Turn a markdown image source into a URL the webview can load. */
  imageUrl(src: string): string;
  /** Store a pasted or dropped image and return the `src` to write in the markdown. */
  saveImage(file: File): Promise<string>;
  openLink(href: string): void;
  /** Ask the user for values. Resolves to null when cancelled. */
  form(dialog: FormDialog): Promise<Record<string, string> | null>;
}

/** One open document. Tabs keep a session each, so undo history survives switching. */
export interface DocSession {
  readonly id: number;
  state: EditorState;
  scrollTop: number;
}

export type EditorCommand =
  | "bold"
  | "italic"
  | "strike"
  | "code"
  | "link"
  | "h1"
  | "h2"
  | "h3"
  | "removeFormat"
  | "blockquote"
  | "math"
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "table"
  | "horizontalRule"
  | "image"
  | "mermaid"
  | "undo"
  | "redo";

/** Toolbar state for the current selection. Emitted only when something in it changes. */
export interface ActiveState {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  link: boolean;
  bulletList: boolean;
  orderedList: boolean;
  taskList: boolean;
  blockquote: boolean;
  /** 0 when the caret is not in a heading. */
  heading: number;
  canUndo: boolean;
  canRedo: boolean;
}

export interface HeadingInfo {
  level: number;
  text: string;
  slug: string;
  /** Document position. Valid until the next change. */
  pos: number;
}

export interface FindState {
  query: string;
  total: number;
  /** 1-based, 0 when there is no match. */
  current: number;
}

export interface EditorEvents {
  /** The document changed. Cheap: nothing is serialized. */
  change(session: DocSession): void;
  active(state: ActiveState): void;
  /** The heading outline changed (debounced and structural: not fired by plain typing). */
  headings(headings: HeadingInfo[]): void;
  find(state: FindState): void;
}

export interface MarkdownEditor {
  /** Parse `text` into a session without showing it. */
  createSession(text: string): DocSession;
  /** Show a session, keeping the scroll position and undo history of the previous one. */
  show(session: DocSession | null): void;
  readonly session: DocSession | null;
  /**
   * Markdown for a session as it is at the time of the call. Incremental: cost is proportional
   * to what changed. Async only because the writer loads on first use.
   */
  markdown(session: DocSession): Promise<string>;
  /**
   * Replace the content with `text` from disk, touching only the blocks that differ. Does not
   * emit `change`: the session now matches the disk.
   */
  applyExternal(session: DocSession, text: string): void;
  run(command: EditorCommand): void;
  headings(): HeadingInfo[];
  scrollToHeading(heading: HeadingInfo): void;
  /** Index in `headings()` of the section at the top of the viewport, or -1. */
  headingAtScroll(): number;
  find(query: string): FindState;
  findStep(direction: 1 | -1): FindState;
  clearFind(): void;
  setTheme(theme: ThemeId): void;
  focus(): void;
  on<K extends keyof EditorEvents>(event: K, listener: EditorEvents[K]): () => void;
  /** Fully rendered, light-themed static copy of the document for printing. */
  renderForPrint(session: DocSession): Promise<HTMLElement>;
  /** Load what features load on first use (tables, printing, the markdown writer, the editing code in `deferred`), so that first use is instant. */
  preload(): Promise<void>;
  destroy(): void;
}

export interface EditorOptions {
  /** Scroll container. The editor creates its own elements inside. */
  mount: HTMLElement;
  host: EditorHost;
  theme: ThemeId;
}
