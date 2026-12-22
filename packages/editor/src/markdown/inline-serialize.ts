import type { Mark, Node } from "prosemirror-model";
import {
  type EscapeLevel,
  escapeText,
  isAsciiPunct,
  isFlankingSpace,
  whitespaceEntity,
} from "./escape.ts";
import { inlineChildren } from "./expel.ts";
import { imageFromHtml } from "./inline-parse.ts";
import { md } from "./md.ts";
import type { ParseEnv } from "./source.ts";

/** Where inline content is written: a paragraph-like block, an ATX heading, or a table cell. */
export type InlineContext = "block" | "heading" | "cell";

interface OpenMark {
  mark: Mark;
  /** Opening markup as written; delimiters close with the same string. */
  markup: string;
  /** Output position after the opening markup (link text starts there). */
  at: number;
}

const DELIMITED = new Set(["em", "strong", "strike"]);
const DELIMITERS: Record<string, string> = { em: "_", strong: "**", strike: "~~" };
const FOOTNOTE_LINE = /(?:^|\n) {0,3}\[\^[^\]\s]+\]$/;
const PUNCTUATION = /[\p{P}\p{S}]/u;
const LONE_SURROGATE = /^[\ud800-\udfff]$/;
const ESCAPE_OR_ENTITY_END =
  /(?:(?:^|[^\\])(?:\\\\)*\\[!-/:-@[-`{-~]|&(?:#\d+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);)$/;

function lastChar(text: string): string {
  const last = text.codePointAt(text.length - 1);
  if (last === undefined) return "";
  const pair = last >= 0xdc00 && last <= 0xdfff ? text.codePointAt(text.length - 2) : undefined;
  return String.fromCodePoint(pair && pair > 0xffff ? pair : last);
}

/** How a character counts for opening and closing emphasis. */
function charClass(ch: string): "space" | "punct" | "other" {
  if (!ch || isFlankingSpace(ch)) return "space";
  // markdown-it reads half of a surrogate pair, left alone by an edit, as punctuation.
  return PUNCTUATION.test(ch) || LONE_SURROGATE.test(ch) ? "punct" : "other";
}

function characterReference(ch: string): string {
  return `&#${ch.codePointAt(0)};`;
}

/** The first character written for an inline node other than text. */
function firstWritten(node: Node): string {
  switch (node.type.name) {
    case "hard_break":
      return (node.attrs.markup as string)[0] as string;
    case "soft_break":
      return "\n";
    case "image":
      return node.attrs.html || node.attrs.width || node.attrs.height ? "<" : "!";
    case "math_inline":
      return "$";
    case "html_inline":
      return "<";
    default:
      return "[";
  }
}

function closingChar(open: OpenMark): string {
  if (open.mark.type.name === "link") return "]";
  if (open.mark.type.name === "html_tag") return "<";
  return open.markup[0] as string;
}

function openingChar(mark: Mark): string {
  switch (mark.type.name) {
    case "link":
      return "[";
    case "html_tag":
      return "<";
    case "strike":
      return "~";
    default:
      return "*";
  }
}

/** Inline nodes that, opening a line, could start a block (an HTML block, a footnote). */
function opensBlock(node: Node | undefined): boolean {
  return node?.type.name === "html_inline" || node?.type.name === "footnote_ref";
}

function isDelimited(mark: Mark): boolean {
  return DELIMITED.has(mark.type.name);
}

/** Marks written as markup around text; code is written per span and literal per text. */
function markupMarks(node: Node): readonly Mark[] {
  return node.marks.filter((mark) => mark.type.name !== "code" && mark.type.name !== "literal");
}

function hasMark(node: Node, name: string): boolean {
  return node.marks.some((mark) => mark.type.name === name);
}

function sameMarks(a: readonly Mark[], b: readonly Mark[]): boolean {
  return a.length === b.length && a.every((mark, i) => mark.eq(b[i] as Mark));
}

function decodeLiteral(src: string): string {
  if (src.length === 2 && src[0] === "\\" && isAsciiPunct(src[1] as string)) return src.slice(1);
  return src.startsWith("&") ? md.utils.unescapeAll(src) : src;
}

/** Source for text carrying the literal mark, when the text is still what the source means. */
function literalSource(node: Node): string | null {
  const literal = node.marks.find((mark) => mark.type.name === "literal");
  if (!literal) return null;
  const src = literal.attrs.src as string;
  // A backslash that escapes nothing would escape what comes after it.
  if (src === "\\") return null;
  const meaning = decodeLiteral(src);
  const text = node.text as string;
  if (!meaning || text.length % meaning.length !== 0) return null;
  const count = text.length / meaning.length;
  return meaning.repeat(count) === text ? src.repeat(count) : null;
}

/**
 * `content` as a code span. `padded`: with a space inside each backtick fence even when not
 * needed, so that a `]:` in it cannot end the label of a definition (`[`a]:b`](/u)`), which
 * would need a destination right after it.
 */
function codeSpan(content: string, table: boolean, padded: boolean): string {
  let size = 1;
  while (new RegExp(`(?:^|[^\`])\`{${size}}(?:[^\`]|$)`).test(content)) size++;
  const fence = "`".repeat(size);
  // Only spaces (U+0020) are stripped, and not from a span of nothing else.
  const needed = padded || /^[` \r\n]|[` \r\n]$/.test(content);
  const pad = needed && /[^ ]/.test(content) ? " " : "";
  const body = table ? content.replace(/\|/g, "\\|") : content;
  return fence + pad + body + pad + fence;
}

/** What a code span as written means: its content without the backticks and the padding. */
function codeContent(markup: string): string {
  const fence = /^`+/.exec(markup)?.[0].length ?? 0;
  const inner = markup.slice(fence, markup.length - fence).replace(/\r\n|\r|\n/g, " ");
  return /^ .* $/s.test(inner) && /[^ ]/.test(inner) ? inner.slice(1, -1) : inner;
}

function linkDestination(href: string): string {
  if (href === "") return "<>";
  const balanced =
    [...href].reduce(
      (depth, ch) => (depth < 0 ? depth : depth + (ch === "(" ? 1 : ch === ")" ? -1 : 0)),
      0,
    ) === 0;
  const escaped = href
    .replace(/\\(?=[!-/:-@[-`{-~]|$)/g, "\\\\")
    .replace(/&(?=#?[A-Za-z0-9]+;)/g, "\\&");
  if (/[\s<>]/.test(href) || /\p{Cc}/u.test(href)) return `<${escaped.replace(/[<>]/g, "\\$&")}>`;
  return balanced ? escaped : escaped.replace(/[()]/g, "\\$&");
}

function linkTitle(title: string | null): string {
  return title === null ? "" : ` "${title.replace(/["\\]/g, "\\$&")}"`;
}

function htmlAttr(name: string, value: string | null): string {
  return value === null ? "" : ` ${name}="${value.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"`;
}

function imageTag(node: Node): string {
  const { src, alt, title, width, height } = node.attrs;
  return `<img${htmlAttr("src", src)}${htmlAttr("alt", alt)}${htmlAttr("title", title)}${htmlAttr("width", width)}${htmlAttr("height", height)}>`;
}

function htmlStillMatches(node: Node): boolean {
  const parsed = imageFromHtml(node.attrs.html as string);
  return ["src", "alt", "title", "width", "height"].every((key) => parsed[key] === node.attrs[key]);
}

class InlineWriter {
  private out = "";
  private lineStart = true;
  /** The last delimiter written, while nothing has followed it yet (see `flanked`). */
  private flank: { side: "open" | "close"; at: number; char: string } | null = null;
  private readonly stack: OpenMark[] = [];
  private readonly children: Node[];
  private readonly context: InlineContext;
  private readonly level: EscapeLevel;
  private readonly env: ParseEnv;

  constructor(parent: Node, context: InlineContext, level: EscapeLevel, env: ParseEnv) {
    this.context = context;
    this.level = level;
    this.env = env;
    this.children = inlineChildren(parent, level === 2);
  }

  write(): string {
    const { children } = this;
    let i = 0;
    while (i < children.length) {
      const node = children[i] as Node;
      if (this.autolink(i)) {
        i++;
        continue;
      }
      this.syncMarks(markupMarks(node), i);
      if (node.isText && hasMark(node, "code")) i = this.code(i);
      else {
        this.node(node, i);
        i++;
      }
    }
    this.syncMarks([], children.length);
    this.protectTrailingWhitespace();
    if (this.context === "heading") this.out = this.out.replace(/(^|[ \t])(#+)$/, "$1\\$2");
    return this.out;
  }

  private emit(text: string): void {
    if (!text) return;
    // `flanked` may rewrite what is already written, so it runs before `out` is read.
    const flanked = this.flanked(text);
    this.out += flanked;
    this.lineStart = false;
  }

  private newline(): void {
    this.out += "\n";
    this.lineStart = true;
    this.flank = null;
  }

  /** Writes `*`, `**` or `~~`; whether it can open or close is settled by what follows it. */
  private emitDelimiter(markup: string, side: "open" | "close"): void {
    const char = markup[0] as string;
    const flank = this.flank;
    if (this.level > 0 && (flank?.side !== side || flank.char !== char)) {
      // A run of other delimiters is what follows the previous run.
      if (flank) this.flanked(markup);
      this.flank = { side, at: this.out.length, char };
    }
    this.out += markup;
    this.lineStart = false;
  }

  /**
   * `text` about to follow a delimiter. A delimiter between a letter and punctuation cannot
   * open (`a*(b)*`) or close (`*(a)*b`), nor can `_` between two letters; writing the letter as
   * a character reference, which starts or ends with punctuation, lets it (`&#97;*(b)*`).
   */
  private flanked(text: string): string {
    const flank = this.flank;
    if (!flank) return text;
    this.flank = null;
    const before = lastChar(this.out.slice(0, flank.at));
    const after = String.fromCodePoint(text.codePointAt(0) as number);
    const underscore = flank.char === "_";
    if (flank.side === "close") {
      if (charClass(after) !== "other" || (charClass(before) !== "punct" && !underscore))
        return text;
      return characterReference(after) + text.slice(after.length);
    }
    if (charClass(before) !== "other" || (charClass(after) !== "punct" && !underscore)) return text;
    const reference = characterReference(before);
    const from = flank.at - before.length;
    // A backslash written before the letter would now escape the `&`.
    const backslashes = /\\*$/.exec(this.out.slice(0, from))?.[0].length ?? 0;
    const prefix = backslashes % 2 ? "\\" : "";
    this.out = this.out.slice(0, from) + prefix + reference + this.out.slice(flank.at);
    const shift = prefix.length + reference.length - before.length;
    for (const open of this.stack) if (open.at > from) open.at += shift;
    return text;
  }

  private protectTrailingWhitespace(): void {
    const entity = whitespaceEntity(this.out.slice(-1));
    if (!entity) return;
    const before = this.out.slice(0, -1);
    // A backslash left before the `&` would escape it.
    const dangling = (/\\*$/.exec(before)?.[0].length ?? 0) % 2 === 1;
    this.out = before + (dangling ? "\\" : "") + entity;
  }

  /** Writes a whole `<url>` or bare URL link in one go when its text is the URL itself. */
  private autolink(index: number): boolean {
    const node = this.children[index] as Node;
    const link = node.marks.find((mark) => mark.type.name === "link");
    if (!node.isText || !link || node.marks.length !== 1) return false;
    const next = this.children[index + 1];
    if (next && link.isInSet(next.marks)) return false;
    const { kind, href } = link.attrs;
    const text = node.text as string;
    if (
      kind === "autolink" &&
      (href === text || href === `mailto:${text}`) &&
      !/[\s<>]/.test(text)
    ) {
      this.syncMarks([], index);
      this.emit(`<${text}>`);
      return true;
    }
    // The most careful level writes a bare URL as a link: what follows it can still extend it.
    if (kind !== "bare" || this.level === 2) return false;
    // Checked with its neighbours: `qwww.a.b` or `www.a.b1.` would not be the same link, and
    // markdown-it does not linkify right after an escape or entity.
    if (ESCAPE_OR_ENTITY_END.test(this.out)) return false;
    const before = this.out.slice(this.out.lastIndexOf("\n") + 1);
    const after = next?.isText ? (next.text as string) : "";
    const start = before.length;
    const first = md.linkify.match(before + text + after)?.find((link) => link.lastIndex > start);
    if (first?.index !== start || first.lastIndex !== start + text.length || first.url !== href)
      return false;
    this.syncMarks([], index);
    this.emit(text);
    return true;
  }

  private delimiter(mark: Mark): string {
    // The most careful level gives each mark its own character, so no run of one can close or
    // split a run of another (`***a*b**` is not what it seems).
    if (this.level === 2) return DELIMITERS[mark.type.name] ?? "";
    const safe = this.level > 0;
    // Right after a closing `*`, another `*` would make one run with it.
    const afterStar = safe && this.flank?.side === "close" && this.flank.char === "*";
    switch (mark.type.name) {
      case "em":
        return afterStar ? "_" : safe || this.wordBefore() ? "*" : mark.attrs.markup;
      case "strong":
        return afterStar ? "__" : safe || this.wordBefore() ? "**" : mark.attrs.markup;
      case "strike":
        return "~~";
      default:
        return "";
    }
  }

  private wordBefore(): boolean {
    return /[\p{L}\p{N}]$/u.test(this.out);
  }

  private openMark(mark: Mark): void {
    let markup: string;
    if (mark.type.name === "link") markup = "[";
    else if (mark.type.name === "html_tag") {
      this.protectHtmlStart();
      markup = mark.attrs.open;
    } else markup = this.delimiter(mark);
    if (isDelimited(mark)) this.emitDelimiter(markup, "open");
    else this.emit(markup);
    this.stack.push({ mark, markup, at: this.out.length });
  }

  private closeMark(open: OpenMark): void {
    const { mark } = open;
    if (mark.type.name === "link") this.emit(this.linkTail(mark, this.out.slice(open.at)));
    else if (mark.type.name === "html_tag") this.emit(mark.attrs.close);
    else this.emitDelimiter(open.markup, "close");
  }

  /** Number of children from `index` on that carry `mark`. */
  private reach(mark: Mark, index: number): number {
    let end = index;
    while (end < this.children.length && mark.isInSet((this.children[end] as Node).marks)) end++;
    return end - index;
  }

  /**
   * Closes the open marks the child at `index` does not have and opens the ones it adds, the
   * longest-running first so that they nest (`***a* b**`).
   */
  private syncMarks(target: readonly Mark[], index: number): void {
    let keep = 0;
    while (keep < this.stack.length && (this.stack[keep] as OpenMark).mark.isInSet(target)) keep++;
    while (this.stack.length > keep) this.closeMark(this.stack.pop() as OpenMark);
    const opening = target.filter((mark) => !this.stack.some((open) => open.mark.eq(mark)));
    const reach = new Map(opening.map((mark) => [mark, this.reach(mark, index)]));
    opening.sort((a, b) => (reach.get(b) as number) - (reach.get(a) as number));
    for (const mark of opening) this.openMark(mark);
  }

  private linkTail(mark: Mark, text: string): string {
    const { href, title, kind, ref } = mark.attrs;
    // The most careful level spells the destination out: `[label]` then `:` would define it.
    if (kind === "ref" && this.level < 2) {
      const label = ref === null || ref === "" ? text : (ref as string);
      const target = this.env.references?.[md.utils.normalizeReference(label)];
      if (target && target.href === href && (target.title || null) === title) {
        if (ref === null) return "]";
        return ref === "" ? "][]" : `][${ref}]`;
      }
    }
    return `](${linkDestination(href)}${linkTitle(title)})`;
  }

  /** Whether some emphasis-like mark open now ends after the child at `index`. */
  private closesAfter(index: number): boolean {
    const next = this.children[index + 1];
    return this.stack.some(
      (open) => isDelimited(open.mark) && (!next || !open.mark.isInSet(next.marks)),
    );
  }

  private opensBefore(): boolean {
    const top = this.stack[this.stack.length - 1];
    return !!top && isDelimited(top.mark) && top.at === this.out.length;
  }

  /** The first character written after the child at `index`, as far as it can be known. */
  private nextChar(index: number): string {
    const next = this.children[index + 1];
    const target = next ? markupMarks(next) : [];
    const top = this.stack[this.stack.length - 1];
    // Closing any mark closes every mark opened after it first.
    if (top && this.stack.some((open) => !open.mark.isInSet(target))) return closingChar(top);
    const opening = target.filter((mark) => !this.stack.some((open) => open.mark.eq(mark)));
    if (opening.length) {
      const reach = (mark: Mark) => this.reach(mark, index + 1);
      return openingChar(opening.reduce((a, b) => (reach(b) > reach(a) ? b : a)));
    }
    // A cell's text is followed by the `|` closing it.
    if (!next) return this.context === "cell" ? "|" : "";
    if (next.type.name === "hard_break" && this.htmlBreak(next, index + 1)) return "<";
    if (!next.isText) return firstWritten(next);
    if (hasMark(next, "code")) return "`";
    return (literalSource(next) ?? (next.text as string))[0] as string;
  }

  private text(node: Node, index: number): void {
    const literal = literalSource(node);
    if (literal !== null) {
      this.emit(literal);
      return;
    }
    let text = node.text as string;
    // Whitespace at the edges of a block is dropped, as markdown itself would: a split paragraph
    // must not leave `&#32;` behind.
    if (this.out === "" && this.stack.length === 0) text = text.replace(/^[ \t]+/, "");
    if (index === this.children.length - 1 && this.stack.length === 0)
      text = text.replace(/[ \t]+$/, "");
    let head = "";
    let tail = "";
    const edgeStart =
      this.opensBefore() || (this.lineStart && this.context === "block") || this.out === "";
    const edgeEnd = this.closesAfter(index) || index === this.children.length - 1;
    if (edgeStart && whitespaceEntity(text[0] as string)) {
      head = whitespaceEntity(text[0] as string) as string;
      text = text.slice(1);
    }
    if (edgeEnd && text && whitespaceEntity(text.slice(-1))) {
      tail = whitespaceEntity(text.slice(-1)) as string;
      text = text.slice(0, -1);
    }
    const nextNode = this.children[index + 1];
    const escaped = escapeText(text, {
      level: this.level,
      table: this.context === "cell",
      brackets: this.stack.some((open) => open.mark.type.name === "link"),
      lineStart: this.lineStart && !head && this.context === "block",
      lineEnd:
        !nextNode || nextNode.type.name === "soft_break" || nextNode.type.name === "hard_break",
      prev: head ? ";" : this.out.slice(-1),
      next: tail ? "&" : this.nextChar(index),
      around: { before: this.plainText(index, -1), after: this.plainText(index, 1) },
    });
    // A footnote reference opening a line, then `:`, would define the footnote.
    const colon = !head && escaped.startsWith(":") && FOOTNOTE_LINE.test(this.out);
    this.emit(head + (colon ? "\\" : "") + escaped + tail);
  }

  /**
   * Text of the text nodes next to the child at `index`, going by `step`, as long as no markup
   * is written between them.
   */
  private plainText(index: number, step: 1 | -1): string {
    const marks = markupMarks(this.children[index] as Node);
    let text = "";
    for (let i = index + step; text.length < 256; i += step) {
      const node = this.children[i];
      if (!node?.isText || hasMark(node, "code") || !sameMarks(markupMarks(node), marks)) break;
      text = step > 0 ? text + node.text : node.text + text;
    }
    return text;
  }

  private code(index: number): number {
    const first = this.children[index] as Node;
    const marks = markupMarks(first);
    let content = "";
    let end = index;
    while (end < this.children.length) {
      const node = this.children[end] as Node;
      if (!node.isText || !hasMark(node, "code") || !sameMarks(markupMarks(node), marks)) break;
      content += node.text;
      end++;
    }
    const markup =
      (first.marks.find((mark) => mark.type.name === "code")?.attrs.markup as string) ?? "";
    // A heading or a cell is one line, so a span from a paragraph that ran over two is not kept.
    const padded = this.level === 2;
    const kept =
      !padded &&
      markup &&
      (this.context === "block" || !/[\r\n]/.test(markup)) &&
      codeContent(markup) === content &&
      this.children
        .slice(index, end)
        .every((node) =>
          node.marks.some((mark) => mark.type.name === "code" && mark.attrs.markup === markup),
        );
    if (kept) this.emit(this.context === "cell" ? markup.replace(/\|/g, "\\|") : markup);
    else this.emit(codeSpan(content, this.context === "cell", padded));
    return end;
  }

  private image(node: Node): string {
    const { src, alt, title, width, height, html, kind, ref } = node.attrs;
    if (html && htmlStillMatches(node)) {
      return this.oneLine(html);
    }
    if (html || width || height) return imageTag(node);
    const altText = escapeText(alt, {
      level: this.level,
      table: this.context === "cell",
      brackets: true,
      lineStart: false,
      lineEnd: false,
      prev: "[",
      next: "]",
    });
    // The most careful level spells the destination out: `[label]` then `:` would define it.
    if (kind === "ref" && this.level < 2) {
      const label = ref === null || ref === "" ? alt : (ref as string);
      const target = this.env.references?.[md.utils.normalizeReference(label)];
      if (target && target.href === src && (target.title || null) === title) {
        return `![${altText}]${ref === null ? "" : `[${ref}]`}`;
      }
    }
    return `![${altText}](${linkDestination(src)}${linkTitle(title)})`;
  }

  /**
   * A heading or a cell is one line: line breaks in raw source become the spaces they mean. The
   * most careful level does the same everywhere, as a line of raw source could open a block (a
   * tab before `>` reaches fewer columns in a quote), except in TeX holding `%`, whose comment
   * would run on.
   */
  private oneLine(source: string, tex = false): string {
    const careful = this.level === 2 && !(tex && source.includes("%"));
    if (this.context === "block" && !careful) return source;
    return source.replace(/[ \t]*(?:\r\n|\r|\n)\s*/g, " ");
  }

  private mathInline(node: Node, index: number): string {
    const { delim } = node.attrs as { delim: string };
    const tex = this.oneLine(node.attrs.tex, true);
    const next = this.children[index + 1];
    const digitAfter = !!next?.isText && /^\d/.test(next.text as string);
    const plain =
      delim === "$" &&
      tex !== "" &&
      !/^\s|\s$/.test(tex) &&
      !/(^|[^\\])\$/.test(tex) &&
      !tex.endsWith("\\") &&
      !digitAfter;
    if (plain) return `$${tex}$`;
    // `$$` opening a line would start a math block.
    const blockLike = this.lineStart && this.context === "block";
    if (delim === "$$" && tex && !tex.includes("$$") && !blockLike) return `$$${tex}$$`;
    return `$\`${tex}\`$`;
  }

  /** Whether the hard break at `index` is written as HTML (`<br>`). */
  private htmlBreak(node: Node, index: number): boolean {
    // Spaces at the end of the block are dropped, so a break before them ends the block.
    const last = this.children
      .slice(index + 1)
      .every(
        (child) =>
          child.isText && (child.text as string).trim() === "" && child.marks.every(isDelimited),
      );
    const opens = this.level > 0 && opensBlock(this.children[index + 1]);
    return (
      (node.attrs.markup as string).startsWith("<") || this.context !== "block" || last || opens
    );
  }

  private hardBreak(node: Node, index: number): void {
    const markup = node.attrs.markup as string;
    if (this.htmlBreak(node, index)) {
      this.html(markup.startsWith("<") ? markup : "<br>");
      return;
    }
    // Trailing spaces on a line with nothing else would make it a blank line.
    const spaces = markup.startsWith(" ") && !this.lineStart;
    if (spaces) this.protectTrailingWhitespace();
    this.out += spaces ? markup : "\\";
    this.newline();
  }

  /**
   * Raw HTML. Opening a block it could start an HTML block (`<!-- -->`, `<div>`, a tag alone on
   * its line), so from level 1 on it is pushed off the line start by a space, which as
   * whitespace at the edge of the block is not content.
   */
  private html(html: string): void {
    this.protectHtmlStart();
    this.emit(this.oneLine(html));
  }

  private protectHtmlStart(): void {
    if (this.out === "" && this.level > 0 && this.context === "block") this.out = "&#32;";
  }

  private node(node: Node, index: number): void {
    switch (node.type.name) {
      case "text":
        this.text(node, index);
        break;
      case "soft_break":
        if (this.context !== "block" || (this.level > 0 && opensBlock(this.children[index + 1])))
          this.emit(" ");
        else {
          this.protectTrailingWhitespace();
          this.newline();
        }
        break;
      case "hard_break":
        this.hardBreak(node, index);
        break;
      case "image":
        this.emit(this.image(node));
        break;
      case "math_inline":
        // Without TeX it shows nothing, and markdown has no way to write it.
        if (node.attrs.tex) this.emit(this.mathInline(node, index));
        break;
      case "html_inline":
        this.html(node.attrs.html);
        break;
      case "footnote_ref":
        this.emit(`[^${node.attrs.label}]`);
        break;
    }
  }
}

/** Markdown for the inline content of `parent`, with lines separated by `\n`. */
export function inlineMarkdown(
  parent: Node,
  context: InlineContext,
  level: EscapeLevel,
  env: ParseEnv,
): string {
  return new InlineWriter(parent, context, level, env).write();
}
