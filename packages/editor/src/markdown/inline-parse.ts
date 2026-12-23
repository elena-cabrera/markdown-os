import type { Token } from "markdown-it";
import {
  type Attrs,
  type Mark,
  type MarkType,
  type Node,
  type NodeType,
  Mark as PMMark,
} from "prosemirror-model";
import { schema } from "../schema.ts";
import { closingTag, markTag, type TagItem } from "./html-tags.ts";
import { md } from "./md.ts";
import { insideAttrs } from "./nesting.ts";
import type { LinkSource } from "./rules/capture.ts";

const { nodes, marks: markTypes } = schema;

const BR_TAG = /^<br\s*\/?>$/i;
const IMG_TAG = /^<img\b/i;
const HTML_ATTR = /\s([A-Za-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;

/** `kind`, `ref` and `markup` of a link or image, from the source captured while parsing. */
export function referenceAttrs(token: Token): {
  kind: "inline" | "ref";
  ref: string | null;
  markup: string | null;
} {
  const tail = (token.meta?.source as LinkSource | undefined)?.tail ?? "(";
  if (tail.startsWith("(")) return { kind: "inline", ref: null, markup: tail };
  return { kind: "ref", ref: tail === "" ? null : tail.slice(1, -1), markup: null };
}

function linkAttrs(token: Token): Attrs {
  const href = String(token.attrGet("href") ?? "");
  const title = token.attrGet("title");
  if (token.markup === "autolink") return { href, title: null, kind: "autolink", ref: null };
  if (token.markup === "linkify") return { href, title: null, kind: "bare", ref: null };
  return { href, title: title === null ? null : String(title), ...referenceAttrs(token) };
}

function plainText(tokens: Token[] | null): string {
  let text = "";
  for (const token of tokens ?? []) {
    if (token.type === "softbreak" || token.type === "hardbreak") text += "\n";
    else if (token.type === "image") text += plainText(token.children);
    else text += token.content;
  }
  return text;
}

function htmlAttrs(html: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const found of html.matchAll(HTML_ATTR)) {
    const value = found[2] ?? found[3] ?? found[4] ?? "";
    attrs[(found[1] as string).toLowerCase()] = md.utils.unescapeAll(value);
  }
  return attrs;
}

/** The attributes an `<img>` tag stands for, as an image node would hold them. */
export function imageFromHtml(html: string): Attrs {
  const attrs = htmlAttrs(html);
  return {
    src: attrs.src ?? "",
    alt: attrs.alt ?? "",
    title: attrs.title ?? null,
    width: attrs.width ?? null,
    height: attrs.height ?? null,
    html,
  };
}

const TEXT_TOKENS = new Set(["text", "text_special", "code_inline"]);

function tagItems(tokens: Token[]): TagItem[] {
  return tokens.map((token) => ({
    html: token.type === "html_inline" ? token.content : null,
    // Delimiters used up by emphasis are left as empty text tokens.
    text: TEXT_TOKENS.has(token.type) && token.content !== "",
  }));
}

class InlineBuilder {
  readonly out: Node[] = [];
  marks: readonly Mark[] = PMMark.none;
  /** Marks in the order they were opened; the same mark can be open twice (`*a *b* c*`). */
  private readonly opened: Mark[] = [];
  private readonly closers = new Map<number, Mark>();
  private readonly tags: TagItem[];
  /** The `inside` attribute of the marks tokens open, by index. */
  private readonly inside: ReadonlyMap<number, string>;

  constructor(tokens: Token[]) {
    this.tags = tagItems(tokens);
    this.inside = insideAttrs(tokens, (index) => {
      const tag = markTag((tokens[index] as Token).content);
      const end = tag ? closingTag(this.tags, index, tag) : -1;
      return end < 0 ? null : end;
    });
  }

  text(text: string, marks: readonly Mark[] = this.marks): void {
    if (!text) return;
    const last = this.out[this.out.length - 1];
    if (last?.isText && PMMark.sameSet(last.marks, marks)) {
      this.out[this.out.length - 1] = schema.text((last.text as string) + text, marks);
    } else this.out.push(schema.text(text, marks));
  }

  leaf(type: NodeType, attrs: Attrs | null = null): void {
    this.out.push(type.create(attrs, null, this.marks));
  }

  open(mark: Mark): void {
    this.opened.push(mark);
    this.marks = mark.addToSet(this.marks);
  }

  close(match: (mark: Mark) => boolean): void {
    const index = this.opened.findLastIndex(match);
    if (index >= 0) this.opened.splice(index, 1);
    this.marks = this.opened.reduce<readonly Mark[]>(
      (set, mark) => mark.addToSet(set),
      PMMark.none,
    );
  }

  closeType(type: MarkType): void {
    this.close((mark) => mark.type === type);
  }

  html(tokens: Token[], index: number): void {
    const html = (tokens[index] as Token).content;
    const closer = this.closers.get(index);
    if (closer) {
      this.close((mark) => mark === closer);
      return;
    }
    if (BR_TAG.test(html)) this.leaf(nodes.hard_break, { markup: html });
    else if (IMG_TAG.test(html)) this.leaf(nodes.image, imageFromHtml(html));
    else this.htmlTag(tokens, index, html);
  }

  /** A paired inline tag becomes the html_tag mark; anything else stays raw html. */
  private htmlTag(tokens: Token[], index: number, html: string): void {
    const tag = markTag(html);
    const close = tag ? closingTag(this.tags, index, tag) : -1;
    if (tag && close >= 0) {
      const mark = markTypes.html_tag.create({
        tag,
        open: html,
        close: (tokens[close] as Token).content,
      });
      this.closers.set(close, mark);
      this.open(mark);
    } else this.leaf(nodes.html_inline, { html });
  }

  token(tokens: Token[], index: number): void {
    const token = tokens[index] as Token;
    const inside = this.inside.get(index) ?? null;
    switch (token.type) {
      case "text":
        this.text(token.content);
        break;
      case "text_special":
        this.text(
          token.content,
          markTypes.literal.create({ src: token.markup }).addToSet(this.marks),
        );
        break;
      case "code_inline":
        this.text(
          token.content,
          markTypes.code.create({ markup: token.meta?.source ?? "" }).addToSet(this.marks),
        );
        break;
      case "softbreak":
        this.leaf(nodes.soft_break);
        break;
      case "hardbreak":
        this.leaf(nodes.hard_break, { markup: token.markup || "\\" });
        break;
      case "em_open":
        this.open(markTypes.em.create({ markup: token.markup, inside }));
        break;
      case "strong_open":
        this.open(markTypes.strong.create({ markup: token.markup, inside }));
        break;
      case "s_open":
        this.open(markTypes.strike.create({ markup: token.markup, inside }));
        break;
      case "link_open":
        this.open(markTypes.link.create({ ...linkAttrs(token), inside }));
        break;
      case "em_close":
        this.closeType(markTypes.em);
        break;
      case "strong_close":
        this.closeType(markTypes.strong);
        break;
      case "s_close":
        this.closeType(markTypes.strike);
        break;
      case "link_close":
        this.closeType(markTypes.link);
        break;
      case "image":
        this.leaf(nodes.image, {
          src: String(token.attrGet("src") ?? ""),
          alt: plainText(token.children),
          title: token.attrGet("title") === null ? null : String(token.attrGet("title")),
          ...referenceAttrs(token),
        });
        break;
      case "html_inline":
        this.html(tokens, index);
        break;
      case "math_inline":
        this.leaf(nodes.math_inline, { tex: token.content, delim: token.markup });
        break;
      case "footnote_ref":
        this.leaf(nodes.footnote_ref, { label: token.content });
        break;
    }
  }
}

/** Inline nodes for the children of a markdown-it `inline` token. */
export function inlineNodes(tokens: Token[]): Node[] {
  const builder = new InlineBuilder(tokens);
  for (let i = 0; i < tokens.length; i++) builder.token(tokens, i);
  return builder.out;
}
