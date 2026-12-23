import { Fragment, type Mark, type Node } from "prosemirror-model";
import { writableUrl } from "./destinations.ts";
import { oneLine, oneLineTex } from "./equal.ts";
import {
  type EscapeLevel,
  escapeText,
  isAsciiPunct,
  isFlankingSpace,
  pairedBrackets,
  whitespaceEntity,
} from "./escape.ts";
import { inlineChildren } from "./expel.ts";
import { imageFromHtml } from "./inline-parse.ts";
import { literalSource, sourceless } from "./inline-source.ts";
import { lineFeeds } from "./lines.ts";
import { md } from "./md.ts";
import { outerFirst } from "./nesting.ts";
import { Output } from "./output.ts";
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
/** Whitespace dropped at the edges of a block, and of a cell (see `trimEdge` in `equal.ts`). */
const BLOCK_EDGE = { start: /^[ \t]+/, end: /[ \t]+$/ };
const CELL_EDGE = { start: /^[ \t\v]+/, end: /[ \t\v]+$/ };
const LONE_SURROGATE = /^[\ud800-\udfff]$/;
/** A character reference ending the text: markdown-it reads none longer than 40 characters. */
const ENTITY_END = /&(?:#\d+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);$/;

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

/**
 * Inline nodes that, opening a line, could start a block: raw HTML or an image written as an
 * `<img>` tag (an HTML block), a footnote reference (a definition).
 */
function opensBlock(node: Node | undefined): boolean {
  if (!node || node.isText) return false;
  return firstWritten(node) === "<" || node.type.name === "footnote_ref";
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

/** Same marks in any order: two HTML tags around the same text can nest either way. */
function sameMarks(a: readonly Mark[], b: readonly Mark[]): boolean {
  return a.length === b.length && a.every((mark) => mark.isInSet(b));
}

/** `content` as a code span, with as many backticks as `markup` had when they will do. */
function codeSpan(content: string, table: boolean, markup: string): string {
  const fits = (size: number) => !new RegExp(`(?:^|[^\`])\`{${size}}(?:[^\`]|$)`).test(content);
  let size = /^`*/.exec(markup)?.[0].length ?? 0;
  if (!size || !fits(size)) for (size = 1; !fits(size); ) size++;
  const fence = "`".repeat(size);
  // A space is stripped from both ends or from none, and not from a span of nothing else.
  const needed = /^`|`$|^[ \r\n][\s\S]*[ \r\n]$/.test(content);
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

/** Line breaks as character references: no line ends inside them, and a carriage return stays one. */
function lineBreakReferences(text: string): string {
  return text.replace(/[\r\n]/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

/** A title, quoted. What would read as something else is escaped: an entity, a line break. */
function linkTitle(title: string | null): string {
  if (title === null) return "";
  const escaped = title.replace(/["\\]/g, "\\$&").replace(/&(?=#?[A-Za-z0-9]+;)/g, "\\&");
  return ` "${lineBreakReferences(escaped)}"`;
}

/** Whether `[x]` then `written` reads as one link to `href` with `title`, and nothing more. */
function saysLink(written: string, href: string, title: string | null): boolean {
  const tokens = md.parseInline(`[x]${written}`, {})[0]?.children ?? [];
  const open = tokens[0];
  return (
    tokens.length === 3 &&
    open?.type === "link_open" &&
    open.attrGet("href") === href &&
    (open.attrGet("title") ?? null) === title
  );
}

function htmlAttr(name: string, value: string | null): string {
  if (value === null) return "";
  return ` ${name}="${lineBreakReferences(value.replace(/&/g, "&amp;").replace(/"/g, "&quot;"))}"`;
}

function imageTag(node: Node): string {
  const { title, width, height } = node.attrs;
  const src = writableUrl(node.attrs.src);
  return `<img${htmlAttr("src", src)}${htmlAttr("alt", node.attrs.alt)}${htmlAttr("title", title)}${htmlAttr("width", width)}${htmlAttr("height", height)}>`;
}

function htmlStillMatches(node: Node): boolean {
  const parsed = imageFromHtml(node.attrs.html as string);
  return ["src", "alt", "title", "width", "height"].every((key) => parsed[key] === node.attrs[key]);
}

/**
 * A textblock without its atoms that have no source: formatting either side of one is one run
 * (`*a**b*` is not `*ab*`), whose edges are where its text ends.
 */
function withoutUnwritten(parent: Node): Node {
  const kept: Node[] = [];
  parent.forEach((child) => {
    if (!sourceless(child)) kept.push(child);
  });
  return kept.length === parent.childCount ? parent : parent.copy(Fragment.from(kept));
}

/**
 * Inline nodes as they are written: text whose source no longer means it is plain text joins
 * the text beside it with the same marks, so a line start is escaped as a whole (`1` then `. a`
 * is `1. a`).
 */
function writtenNodes(nodes: readonly Node[]): Node[] {
  const out: Node[] = [];
  for (const node of nodes) {
    const literal = node.marks.find((mark) => mark.type.name === "literal");
    const item =
      literal && literalSource(node) === null ? node.mark(literal.removeFromSet(node.marks)) : node;
    const last = out[out.length - 1];
    if (last?.isText && item.isText && sameMarks(last.marks, item.marks))
      out[out.length - 1] = last.type.schema.text(`${last.text}${item.text}`, last.marks);
    else out.push(item);
  }
  return out;
}

/** The text of the run of plain text a child is in, and where the child starts in it. */
interface PlainRun {
  text: string;
  at: number;
}

/**
 * For each child, its run of plain text: text nodes side by side with the same markup and no
 * code. Other children have none.
 */
function plainRuns(children: readonly Node[]): PlainRun[] {
  const plain = (node: Node | undefined) => !!node?.isText && !hasMark(node, "code");
  const out: PlainRun[] = [];
  let start = 0;
  while (start < children.length) {
    const first = children[start] as Node;
    if (!plain(first)) {
      out.push({ text: "", at: 0 });
      start++;
      continue;
    }
    const marks = markupMarks(first);
    const starts: number[] = [];
    let text = "";
    let end = start;
    for (; plain(children[end]) && sameMarks(markupMarks(children[end] as Node), marks); end++) {
      starts.push(text.length);
      text += (children[end] as Node).text;
    }
    for (const at of starts) out.push({ text, at });
    start = end;
  }
  return out;
}

class InlineWriter {
  private readonly out = new Output();
  /** The last character of `out`. */
  private last = "";
  private lineStart = true;
  /** The last delimiter written, while nothing has followed it yet (see `flanked`). */
  private flank: { side: "open" | "close"; at: number; char: string; before: string } | null = null;
  private readonly stack: OpenMark[] = [];
  private readonly children: Node[];
  private readonly context: InlineContext;
  private readonly level: EscapeLevel;
  private readonly env: ParseEnv;
  /** Built when first needed (see `around`). */
  private runs: PlainRun[] | null = null;
  /** Where the last bare link written starts, while what is before it stays as written. */
  private address = -1;

  constructor(parent: Node, context: InlineContext, level: EscapeLevel, env: ParseEnv) {
    this.context = context;
    this.level = level;
    this.env = env;
    this.children = writtenNodes(inlineChildren(withoutUnwritten(parent), level === 2));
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
    const out = this.out.toString();
    return this.context === "heading" ? out.replace(/(^|[ \t])(#+)$/, "$1\\$2") : out;
  }

  private append(text: string): void {
    this.out.append(text);
    this.last = lastChar(text) || this.last;
  }

  /** Replaces what is written between `from` and `to`. */
  private rewrite(from: number, to: number, text: string): void {
    if (from < this.address) this.address = -1;
    this.out.replace(from, to, text);
    this.last = this.out.charBefore(this.out.length);
  }

  private emit(text: string): void {
    if (!text) return;
    // `flanked` may rewrite what is already written, so it runs before `out` is read.
    const flanked = this.flanked(text);
    this.append(flanked);
    this.lineStart = false;
  }

  private newline(): void {
    this.append("\n");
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
      this.flank = { side, at: this.out.length, char, before: this.last };
    }
    this.append(markup);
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
    const { before } = flank;
    const after = String.fromCodePoint(text.codePointAt(0) as number);
    const underscore = flank.char === "_";
    if (flank.side === "close") {
      if (charClass(after) !== "other" || (charClass(before) !== "punct" && !underscore))
        return text;
      return characterReference(after) + text.slice(after.length);
    }
    if (charClass(before) !== "other" || (charClass(after) !== "punct" && !underscore)) return text;
    this.referBack(flank.at);
    return text;
  }

  /**
   * Writes the letter ending at `end` as a character reference. Delimiters opened right before
   * it are now followed by punctuation, so they cannot open after a letter either: the letter
   * before them is written as a reference too (`a**&#98;*(c)***` is `&#97;**&#98;*(c)***`).
   */
  private referBack(end: number): void {
    const before = this.out.charBefore(end);
    const from = end - before.length;
    // A backslash written before the letter would now escape the `&`.
    const prefix = this.out.runBefore(from, "\\") % 2 ? "\\" : "";
    const reference = prefix + characterReference(before);
    this.rewrite(from, end, reference);
    const shift = reference.length - before.length;
    for (const open of this.stack) if (open.at > from) open.at += shift;
    const start = from - this.out.runBefore(from, "*_~");
    const opened = this.stack.some((open) => open.at > start && open.at <= from);
    if (opened && charClass(this.out.charBefore(start)) === "other") this.referBack(start);
  }

  private protectTrailingWhitespace(): void {
    const entity = whitespaceEntity(this.last, this.context === "cell");
    if (!entity) return;
    const end = this.out.length;
    // A backslash left before the `&` would escape it.
    const dangling = this.out.runBefore(end - 1, "\\") % 2 === 1;
    this.rewrite(end - 1, end, (dangling ? "\\" : "") + entity);
  }

  /**
   * Writes a whole `<url>` or bare URL link in one go when its text is the URL itself, inside
   * whatever formatting is around it.
   */
  private autolink(index: number): boolean {
    const node = this.children[index] as Node;
    const link = node.marks.find((mark) => mark.type.name === "link");
    if (!node.isText || !link) return false;
    const around = markupMarks(node).filter((mark) => mark !== link);
    if (around.length !== node.marks.length - 1) return false;
    const next = this.children[index + 1];
    if (next && link.isInSet(next.marks)) return false;
    const { kind, href } = link.attrs;
    const text = node.text as string;
    const angled = (href === text || href === `mailto:${text}`) && !/[\s<>]/.test(text);
    if (kind === "autolink" && angled) {
      this.syncMarks(around, index);
      this.emit(`<${text}>`);
      return true;
    }
    // The most careful level writes a bare URL as a link: what follows it can still extend it.
    if (kind !== "bare" || this.level === 2 || !this.readsBare(text, href, around, index + 1))
      return false;
    const looked = !this.markupBefore(around);
    this.syncMarks(around, index);
    this.address = looked ? this.out.length : -1;
    this.emit(text);
    return true;
  }

  /**
   * Whether `text`, written next with the marks `around` it, reads as a bare link to `href`.
   * markdown-it links in two ways: an address with `://` from the source as it goes, markup
   * after it too (`https://a.b/c_` takes the `_` that would close emphasis), and any other in
   * the run of text it is in (`qwww.a.b` or `www.a.b1.` would not be the same link).
   */
  private readsBare(text: string, href: string, around: readonly Mark[], index: number): boolean {
    const next = this.children[index];
    const target = next ? markupMarks(next) : [];
    const closing = around.filter((mark) => !mark.isInSet(target));
    const opening = target.filter((mark) => !mark.isInSet(around));
    const plain = next?.isText && !hasMark(next, "code") ? (next.text as string) : null;
    const markupAfter =
      closing
        .reverse()
        .map((mark) => this.closingMarkup(mark))
        .join("") + opening.map(openingChar).join("");
    const markupBefore = this.markupBefore(around);

    if (
      /^[a-z][a-z0-9.+-]*:\/\//i.test(text) &&
      (markupBefore || !/[a-z0-9.+-]/i.test(this.last))
    ) {
      const after =
        plain ?? (next && (next.isText ? this.writtenCode(index)[0] : firstWritten(next))) ?? "";
      const found = md.linkify.matchAtStart(text + markupAfter + after);
      if (found) return found.url.replace(/\*+$/, "") === text && href === text;
    }
    // Text right after an escape or entity is not linked.
    if (!markupBefore && this.endsInEscapeOrReference()) return false;
    // No address holds whitespace. After a bare link checked with what is before it, linking
    // goes on as it would from the character before that link, so reading from there is enough.
    const before = markupBefore
      ? ""
      : this.out.slice(this.out.wordStart(Math.max(0, this.address - 1)));
    const start = before.length;
    const first = md.linkify
      .match(before + text + (markupAfter ? "" : (plain ?? "")))
      ?.find((found) => found.lastIndex > start);
    return first?.index === start && first.lastIndex === start + text.length && first.url === href;
  }

  /** Whether markup is written between what is written and text with the marks `around`. */
  private markupBefore(around: readonly Mark[]): boolean {
    return (
      around.some((mark) => !this.stack.some((open) => open.mark.eq(mark))) ||
      this.stack.some((open) => !open.mark.isInSet(around))
    );
  }

  /** What closes `mark`, open already or about to be. */
  private closingMarkup(mark: Mark): string {
    if (mark.type.name === "html_tag") return mark.attrs.close;
    return this.stack.find((open) => open.mark.eq(mark))?.markup ?? this.delimiter(mark);
  }

  private endsInEscapeOrReference(): boolean {
    const end = this.out.length;
    const escaped = isAsciiPunct(this.last) && this.out.runBefore(end - 1, "\\") % 2 === 1;
    return escaped || ENTITY_END.test(this.out.slice(Math.max(0, end - 40)));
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
    return /[\p{L}\p{N}]/u.test(this.last);
  }

  private openMark(mark: Mark, index: number): void {
    let markup: string;
    if (mark.type.name === "link") {
      if (this.labelEndsInCode(mark, index)) this.protectBlockStart();
      markup = "[";
    } else if (mark.type.name === "html_tag") {
      this.protectBlockStart();
      markup = this.oneLine(mark.attrs.open);
    } else markup = this.delimiter(mark);
    if (isDelimited(mark)) this.emitDelimiter(markup, "open");
    else this.emit(markup);
    this.stack.push({ mark, markup, at: this.out.length });
  }

  private closeMark(open: OpenMark): void {
    const { mark } = open;
    if (mark.type.name === "link") this.emit(this.linkTail(mark, this.out.slice(open.at)));
    else if (mark.type.name === "html_tag") this.emit(this.oneLine(mark.attrs.close));
    else this.emitDelimiter(open.markup, "close");
  }

  /**
   * Whether the text of the link `mark` opening at `index` has `]:` inside code. Opening the
   * block, `[` then that would be a definition whose label ends in the code span.
   */
  private labelEndsInCode(mark: Mark, index: number): boolean {
    const end = index + this.reach(mark, index);
    return this.children
      .slice(index, end)
      .some((node) => node.isText && hasMark(node, "code") && (node.text as string).includes("]:"));
  }

  /** Number of children from `index` on that carry `mark`. */
  private reach(mark: Mark, index: number): number {
    let end = index;
    while (end < this.children.length && mark.isInSet((this.children[end] as Node).marks)) end++;
    return end - index;
  }

  /**
   * The marks of `target` that open at the child at `index`, outermost first: the longest, and
   * of those over the same text the one that goes outside (see `nesting.ts`). A mark that goes
   * inside a link opening with it stays inside, to open again after the link if it runs on and
   * can open there (not before a space).
   */
  private opening(target: readonly Mark[], index: number): Mark[] {
    const opening = target.filter((mark) => !this.stack.some((open) => open.mark.eq(mark)));
    if (opening.length < 2) return opening;
    const reach = new Map(opening.map((mark) => [mark, this.reach(mark, index)]));
    const length = (mark: Mark) => reach.get(mark) as number;
    const inLink = (a: Mark, b: Mark) => {
      // A tag right inside a link is not told from one around it, which may hold more.
      if (b.type.name !== "link" || a.type.name === "html_tag" || outerFirst(a, b) <= 0)
        return false;
      const after = this.children[index + length(b)];
      if (!after) return true;
      const first = after.isText ? String.fromCodePoint(after.text?.codePointAt(0) ?? 32) : "";
      return charClass(first || firstWritten(after)) !== "space";
    };
    return opening.sort(
      (a, b) =>
        Number(inLink(a, b)) - Number(inLink(b, a)) || length(b) - length(a) || outerFirst(a, b),
    );
  }

  /**
   * Closes the open marks the child at `index` does not have and opens the ones it adds, the
   * longest-running first so that they nest (`***a* b**`).
   */
  private syncMarks(target: readonly Mark[], index: number): void {
    let keep = 0;
    while (
      keep < this.stack.length &&
      this.stays((this.stack[keep] as OpenMark).mark, keep, target)
    )
      keep++;
    while (this.stack.length > keep) this.closeMark(this.stack.pop() as OpenMark);
    for (const mark of this.opening(target, index)) this.openMark(mark, index);
  }

  /**
   * Whether `mark`, open at depth `depth`, stays open for marks `target`. An HTML tag that goes
   * inside another tag the target opens anew is closed, to open again inside it: tags nest
   * as the target orders them.
   */
  private stays(mark: Mark, depth: number, target: readonly Mark[]): boolean {
    const at = target.findIndex((other) => other.eq(mark));
    if (at < 0) return false;
    if (mark.type.name !== "html_tag") return true;
    const open = this.stack.slice(0, depth);
    return target
      .slice(0, at)
      .every((outer) => outer.type !== mark.type || open.some((item) => item.mark.eq(outer)));
  }

  private linkTail(mark: Mark, text: string): string {
    const { href, title, kind, ref, markup } = mark.attrs;
    // The most careful level spells the destination out: `[label]` then `:` would define it.
    if (kind === "ref" && this.level < 2) {
      const label = ref === null || ref === "" ? text : (ref as string);
      const target = this.env.references?.[md.utils.normalizeReference(label)];
      if (target && target.href === href && (target.title || null) === title) {
        if (ref === null) return "]";
        return ref === "" ? "][]" : `][${ref}]`;
      }
      // A shortcut or collapsed link whose text changed names its definition in full.
      const definition = ref ? undefined : this.env.labels?.get(`${href}\n${title ?? ""}`);
      if (definition) return `][${definition}]`;
    }
    return `]${this.destination(href, title, markup)}`;
  }

  /** `(href "title")`, or as the author wrote it while it still says them on one line. */
  private destination(href: string, title: string | null, markup: string | null): string {
    const kept = markup !== null && this.level < 2 && !/[\r\n]/.test(markup);
    if (kept && saysLink(markup, href, title)) return this.inCell(markup);
    return `(${this.inCell(linkDestination(writableUrl(href)) + linkTitle(title))})`;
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
    const first = this.opening(target, index + 1)[0];
    if (first) return openingChar(first);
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
    const edge = this.context === "cell" ? CELL_EDGE : BLOCK_EDGE;
    if (this.out.length === 0 && this.stack.length === 0) text = text.replace(edge.start, "");
    if (index === this.children.length - 1 && this.stack.length === 0)
      text = text.replace(edge.end, "");
    let head = "";
    let tail = "";
    const edgeStart =
      this.opensBefore() || (this.lineStart && this.context === "block") || this.out.length === 0;
    const edgeEnd = this.closesAfter(index) || index === this.children.length - 1;
    const cell = this.context === "cell";
    if (edgeStart && whitespaceEntity(text[0] as string, cell)) {
      head = whitespaceEntity(text[0] as string, cell) as string;
      text = text.slice(1);
    }
    if (edgeEnd && text && whitespaceEntity(text.slice(-1), cell)) {
      tail = whitespaceEntity(text.slice(-1), cell) as string;
      text = text.slice(0, -1);
    }
    const nextNode = this.children[index + 1];
    const escaped = escapeText(text, {
      level: this.level,
      table: this.context === "cell",
      brackets: this.inLinkText() && !pairedBrackets(text),
      lineStart: this.lineStart && !head && this.context === "block",
      continuation: this.out.length > 0,
      lineEnd:
        !nextNode || nextNode.type.name === "soft_break" || nextNode.type.name === "hard_break",
      prev: head ? ";" : this.last,
      next: tail ? "&" : this.nextChar(index),
      around: this.level > 0 ? this.around(index) : undefined,
    });
    // A footnote reference opening a line, then `:`, would define the footnote. In link text,
    // then `(` or `[`, it would be a link of its own, which link text cannot hold.
    const colon =
      !head &&
      escaped.startsWith(":") &&
      this.last === "]" &&
      FOOTNOTE_LINE.test(this.out.slice(this.out.lineStart()));
    const afterNote = !head && this.children[index - 1]?.type.name === "footnote_ref";
    const inLink = afterNote && /^[([]/.test(escaped) && this.inLinkText();
    this.emit(head + (colon || inLink ? "\\" : "") + escaped + tail);
  }

  private inLinkText(): boolean {
    return this.stack.some((open) => open.mark.type.name === "link");
  }

  /**
   * Up to 256 characters of the text written next to the child at `index` with no markup
   * between: what an autolink could run into.
   */
  private around(index: number): { before: string; after: string } {
    this.runs ??= plainRuns(this.children);
    const { text, at } = this.runs[index] as PlainRun;
    const end = at + ((this.children[index] as Node).text?.length ?? 0);
    return { before: text.slice(Math.max(0, at - 256), at), after: text.slice(end, end + 256) };
  }

  private code(index: number): number {
    const [written, end] = this.writtenCode(index);
    this.emit(written);
    return end;
  }

  /** The code span starting with the child at `index` as written, and the index after it. */
  private writtenCode(index: number): [string, number] {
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
    // The most careful level writes every span anew.
    const kept =
      this.level < 2 &&
      markup &&
      (this.context === "block" || !/[\r\n]/.test(markup)) &&
      codeContent(markup) === content &&
      this.children
        .slice(index, end)
        .every((node) =>
          node.marks.some((mark) => mark.type.name === "code" && mark.attrs.markup === markup),
        );
    if (kept) return [this.context === "cell" ? markup.replace(/\|/g, "\\|") : markup, end];
    return [codeSpan(content, this.context === "cell", this.level < 2 ? markup : ""), end];
  }

  private image(node: Node): string {
    const { src, alt, title, width, height, html, kind, ref, markup } = node.attrs;
    if (html && htmlStillMatches(node)) {
      return this.oneLine(html);
    }
    if (html || width || height) return this.oneLine(imageTag(node));
    const escaped = escapeText(alt, {
      level: this.level,
      table: this.context === "cell",
      brackets: !pairedBrackets(alt),
      lineStart: false,
      lineEnd: false,
      prev: "[",
      next: "]",
    });
    // A line break in alt text can only be written as itself in a paragraph, where it may still
    // end the paragraph or start a block: the most careful level writes a reference.
    const oneLine = this.context !== "block" || this.level === 2;
    const altText = oneLine ? lineBreakReferences(escaped) : escaped;
    // The most careful level spells the destination out: `[label]` then `:` would define it.
    if (kind === "ref" && this.level < 2) {
      const label = ref === null || ref === "" ? alt : (ref as string);
      const target = this.env.references?.[md.utils.normalizeReference(label)];
      if (target && target.href === src && (target.title || null) === title) {
        return `![${altText}]${ref === null ? "" : `[${ref}]`}`;
      }
    }
    return `![${altText}]${this.destination(src, title, markup)}`;
  }

  /**
   * Raw source as it can be written here. A heading or a cell is one line: line breaks in it
   * become the spaces they mean. The most careful level does the same everywhere, as a line of
   * raw source could open a block (a tab before `>` reaches fewer columns in a quote).
   */
  private oneLine(source: string, tex = false): string {
    if (this.context === "block" && this.level < 2) return lineFeeds(source);
    return this.inCell(tex ? oneLineTex(source) : oneLine(source));
  }

  /**
   * Source that is not text, escaped for a cell: a `|` would end the cell. The table takes the
   * backslash off before the cell is read, so math, HTML and destinations keep their `|`.
   */
  private inCell(source: string): string {
    return this.context === "cell" ? source.replace(/\|/g, "\\|") : source;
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

  /**
   * A footnote reference, or the text it was written as when its definition is gone: unescaped,
   * that text followed by `(` or `[` would read as a link.
   */
  private footnoteRef(label: string): string {
    const reference = `[^${label}]`;
    if (this.env.footnotes?.has(label)) return reference;
    return escapeText(reference, {
      level: 2,
      table: this.context === "cell",
      brackets: true,
      lineStart: false,
      lineEnd: false,
      prev: "",
      next: "",
    });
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
    this.append(spaces ? markup : "\\");
    this.newline();
  }

  /**
   * Raw HTML. Opening a block it could start an HTML block (`<!-- -->`, `<div>`, a tag alone on
   * its line), so from level 1 on it is pushed off the line start by a space, which as
   * whitespace at the edge of the block is not content.
   */
  private html(html: string): void {
    this.protectBlockStart();
    this.emit(this.oneLine(html));
  }

  private protectBlockStart(): void {
    if (this.out.length === 0 && this.level > 0 && this.context === "block") this.append("&#32;");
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
          // Only spaces are dropped at the end of a line.
          if (this.last !== "\t" || this.level > 0) this.protectTrailingWhitespace();
          this.newline();
        }
        break;
      case "hard_break":
        this.hardBreak(node, index);
        break;
      case "image": {
        const markdown = this.image(node);
        if (markdown.startsWith("<")) this.protectBlockStart();
        this.emit(markdown);
        break;
      }
      case "math_inline":
        this.emit(this.mathInline(node, index));
        break;
      case "html_inline":
        this.html(node.attrs.html);
        break;
      case "footnote_ref":
        this.emit(this.footnoteRef(node.attrs.label));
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
