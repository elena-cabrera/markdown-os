import type {
  ActiveState,
  DocSession,
  EditorCommand,
  EditorEvents,
  FindState,
  HeadingInfo,
  MarkdownEditor,
  ThemeId,
} from "@markdown-os/editor";

/**
 * Stand-in for the real editor while it is being written: the "document" is the markdown
 * text, shown in a textarea when a mount element is given. Each edit makes a new document
 * object, like a ProseMirror transaction does, so identity-based dirty tracking works.
 */
interface FakeSession extends DocSession {
  text: string;
}

const INACTIVE: ActiveState = {
  bold: false,
  italic: false,
  strike: false,
  code: false,
  link: false,
  bulletList: false,
  orderedList: false,
  taskList: false,
  blockquote: false,
  heading: 0,
  canUndo: false,
  canRedo: false,
};

function stateFor(text: string): DocSession["state"] {
  return { doc: { text } } as unknown as DocSession["state"];
}

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
}

export class FakeEditor implements MarkdownEditor {
  session: FakeSession | null = null;
  theme: ThemeId;
  readonly commands: EditorCommand[] = [];
  private nextId = 1;
  private readonly listeners: { [K in keyof EditorEvents]: Set<EditorEvents[K]> } = {
    change: new Set(),
    active: new Set(),
    headings: new Set(),
    find: new Set(),
  };
  private readonly textarea: HTMLTextAreaElement | null;
  private query = "";
  private current = 0;

  constructor(mount?: HTMLElement, theme: ThemeId = "light") {
    this.theme = theme;
    if (!mount) {
      this.textarea = null;
      return;
    }
    const textarea = document.createElement("textarea");
    textarea.className = "fake-editor";
    textarea.setAttribute("aria-label", "Markdown WYSIWYG editor");
    textarea.addEventListener("input", () => {
      if (this.session) this.edit(this.session, textarea.value);
    });
    mount.append(textarea);
    this.textarea = textarea;
  }

  createSession(text: string): DocSession {
    const session: FakeSession = { id: this.nextId++, state: stateFor(text), scrollTop: 0, text };
    return session;
  }

  show(session: DocSession | null): void {
    this.session = session as FakeSession | null;
    if (this.textarea) {
      this.textarea.value = this.session?.text ?? "";
      this.textarea.hidden = !session;
    }
    this.emit("active", { ...INACTIVE, canUndo: Boolean(session) });
    this.emit("headings", this.headings());
  }

  /** Simulates the user typing: the document gets a new identity. */
  edit(session: DocSession, text: string): void {
    const fake = session as FakeSession;
    fake.text = text;
    fake.state = stateFor(text);
    if (fake === this.session && this.textarea && this.textarea.value !== text) {
      this.textarea.value = text;
    }
    this.emit("change", fake);
    if (fake === this.session) this.emit("headings", this.headings());
  }

  async markdown(session: DocSession): Promise<string> {
    return (session as FakeSession).text;
  }

  applyExternal(session: DocSession, text: string): void {
    this.edit(session, text);
  }

  run(command: EditorCommand): void {
    this.commands.push(command);
  }

  headings(): HeadingInfo[] {
    const lines = this.session?.text.split("\n") ?? [];
    const headings: HeadingInfo[] = [];
    lines.forEach((line, index) => {
      const match = /^(#{1,6})\s+(.*)$/.exec(line);
      if (match?.[1] && match[2] !== undefined) {
        headings.push({ level: match[1].length, text: match[2], slug: slug(match[2]), pos: index });
      }
    });
    return headings;
  }

  scrollToHeading(_heading: HeadingInfo): void {}

  headingAtScroll(): number {
    return this.headings().length > 0 ? 0 : -1;
  }

  find(query: string): FindState {
    this.query = query;
    this.current = this.count() > 0 ? 1 : 0;
    return this.findState();
  }

  findStep(direction: 1 | -1): FindState {
    const total = this.count();
    if (total > 0) this.current = ((this.current - 1 + direction + total) % total) + 1;
    return this.findState();
  }

  clearFind(): void {
    this.query = "";
    this.current = 0;
  }

  setTheme(theme: ThemeId): void {
    this.theme = theme;
  }

  focus(): void {
    this.textarea?.focus();
  }

  on<K extends keyof EditorEvents>(event: K, listener: EditorEvents[K]): () => void {
    this.listeners[event].add(listener);
    return () => this.listeners[event].delete(listener);
  }

  async renderForPrint(session: DocSession): Promise<HTMLElement> {
    const article = document.createElement("article");
    article.textContent = (session as FakeSession).text;
    return article;
  }

  async preload(): Promise<void> {}

  destroy(): void {
    this.textarea?.remove();
  }

  private count(): number {
    if (!this.query || !this.session) return 0;
    return this.session.text.toLowerCase().split(this.query.toLowerCase()).length - 1;
  }

  private findState(): FindState {
    const state = { query: this.query, total: this.count(), current: this.current };
    this.emit("find", state);
    return state;
  }

  private emit<K extends keyof EditorEvents>(event: K, ...args: Parameters<EditorEvents[K]>): void {
    for (const listener of this.listeners[event]) {
      (listener as (...values: Parameters<EditorEvents[K]>) => void)(...args);
    }
  }
}
