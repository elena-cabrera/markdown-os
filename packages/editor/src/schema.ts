import { type Attrs, type NodeSpec, Schema } from "prosemirror-model";
import { writableAlt, writableUrl } from "./markdown/destinations.ts";

/**
 * Document model for one markdown file.
 *
 * Every block node carries `sid`, the id of the source record it was parsed from
 * (see `markdown/source.ts`). It survives edits, so the serializer can tell which blocks
 * are untouched and re-emit their original bytes. `null` means "created in the editor".
 *
 * Attributes named `markup` (or `marker`, `fence`, `delim`) keep the author's choice of
 * syntax so that an edited block is written back in the same style.
 */
const sid = { default: null as number | null };

/** The number markdown can open an ordered list with nearest to `start`: 0 to 999999999. */
export function writableStart(start: number): number {
  return Number.isFinite(start) ? Math.min(Math.max(Math.trunc(start), 0), 999_999_999) : 1;
}

export type AlertKind = "note" | "tip" | "important" | "warning" | "caution";
export type CellAlign = "left" | "center" | "right" | null;

const cellAttrs = {
  colspan: { default: 1 },
  rowspan: { default: 1 },
  colwidth: { default: null as number[] | null },
  align: { default: null as CellAlign },
};

/** A link from a page; one whose text is its own address is a bare address, as when typed. */
function linkAttrs(dom: HTMLElement): Attrs {
  const href = writableUrl(dom.getAttribute("href") ?? "");
  const title = dom.getAttribute("title");
  const text = dom.textContent ?? "";
  const bare =
    !title &&
    ((/^https?:/i.test(text) && text === href) ||
      (/^www\./i.test(text) && `http://${text}` === href) ||
      `mailto:${text}` === href);
  return { href, title, kind: bare ? "bare" : "inline" };
}

function cellDom(tag: "td" | "th", attrs: Attrs): [string, Record<string, string>, 0] {
  return [tag, attrs.align ? { style: `text-align:${attrs.align}` } : {}, 0];
}

function cellSpec(tag: "td" | "th", role: "cell" | "header_cell"): NodeSpec {
  return {
    content: "inline*",
    attrs: cellAttrs,
    tableRole: role,
    isolating: true,
    parseDOM: [
      {
        tag,
        getAttrs: (dom) => ({ align: ((dom as HTMLElement).style.textAlign || null) as CellAlign }),
      },
    ],
    toDOM: (node) => cellDom(tag, node.attrs),
  };
}

export const schema = new Schema({
  topNode: "doc",
  nodes: {
    /** `frontmatter` is the verbatim YAML block including both `---` lines, or null. */
    doc: { content: "block+", attrs: { frontmatter: { default: null as string | null } } },

    paragraph: {
      content: "inline*",
      group: "block",
      attrs: { sid },
      parseDOM: [{ tag: "p" }],
      toDOM: () => ["p", 0],
    },
    heading: {
      content: "inline*",
      group: "block",
      attrs: { sid, level: { default: 1 }, style: { default: "atx" as "atx" | "setext" } },
      defining: true,
      parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } })),
      toDOM: (node) => [`h${node.attrs.level}`, 0],
    },
    blockquote: {
      content: "block+",
      group: "block",
      attrs: { sid, alert: { default: null as AlertKind | null } },
      defining: true,
      parseDOM: [{ tag: "blockquote" }],
      toDOM: (node) => [
        "blockquote",
        node.attrs.alert ? { class: `md-alert md-alert-${node.attrs.alert}` } : {},
        0,
      ],
    },
    horizontal_rule: {
      group: "block",
      attrs: { sid, markup: { default: "---" } },
      parseDOM: [{ tag: "hr" }],
      toDOM: () => ["hr"],
    },
    bullet_list: {
      content: "list_item+",
      group: "block list",
      attrs: { sid, marker: { default: "-" as "-" | "*" | "+" }, tight: { default: true } },
      parseDOM: [{ tag: "ul" }],
      toDOM: (node) => ["ul", node.attrs.tight ? { "data-tight": "" } : {}, 0],
    },
    ordered_list: {
      content: "list_item+",
      group: "block list",
      attrs: {
        sid,
        start: { default: 1 },
        delim: { default: "." as "." | ")" },
        tight: { default: true },
      },
      parseDOM: [
        {
          tag: "ol",
          getAttrs: (dom) => ({
            start: writableStart(Number((dom as HTMLElement).getAttribute("start") ?? 1)),
          }),
        },
      ],
      toDOM: (node) => [
        "ol",
        {
          ...(node.attrs.start === 1 ? {} : { start: String(node.attrs.start) }),
          ...(node.attrs.tight ? { "data-tight": "" } : {}),
        },
        0,
      ],
    },
    /** `checked` is null for a plain item, true/false for a task item. */
    list_item: {
      content: "paragraph block*",
      attrs: { sid, checked: { default: null as boolean | null } },
      defining: true,
      parseDOM: [
        {
          tag: "li",
          getAttrs: (dom) => {
            const box = (dom as HTMLElement).querySelector<HTMLInputElement>(
              ":scope > input[type=checkbox], :scope > p > input[type=checkbox], :scope > label > input[type=checkbox]",
            );
            return { checked: box ? box.checked : null };
          },
        },
      ],
      toDOM: (node) =>
        node.attrs.checked === null
          ? ["li", 0]
          : ["li", { class: "task-item", "data-checked": String(node.attrs.checked) }, 0],
    },
    /** Fenced or indented code. The text is edited in place. */
    code_block: {
      content: "text*",
      marks: "",
      group: "block",
      code: true,
      defining: true,
      attrs: {
        sid,
        /** Full info string, e.g. `ts title="a.ts"`. The language is its first word. */
        info: { default: "" },
        /** Opening fence, or null for an indented code block. */
        fence: { default: "```" as string | null },
      },
      parseDOM: [{ tag: "pre", preserveWhitespace: "full" }],
      toDOM: () => ["pre", ["code", 0]],
    },
    mermaid: {
      group: "block",
      atom: true,
      attrs: {
        sid,
        code: { default: "" },
        info: { default: "mermaid" },
        fence: { default: "```" },
      },
      toDOM: (node) => ["pre", { class: "md-mermaid" }, node.attrs.code],
      parseDOM: [
        {
          tag: "pre.md-mermaid",
          priority: 60,
          getAttrs: (dom) => ({ code: (dom as HTMLElement).textContent ?? "" }),
        },
      ],
    },
    math_block: {
      group: "block",
      atom: true,
      attrs: { sid, tex: { default: "" } },
      toDOM: (node) => ["pre", { class: "md-math" }, node.attrs.tex],
      parseDOM: [
        {
          tag: "pre.md-math",
          priority: 60,
          getAttrs: (dom) => ({ tex: (dom as HTMLElement).textContent ?? "" }),
        },
      ],
    },
    /** Raw HTML block, rendered sanitised. Edited as source. */
    html_block: {
      group: "block",
      atom: true,
      attrs: { sid, html: { default: "" } },
      toDOM: (node) => ["pre", { class: "md-html" }, node.attrs.html],
      parseDOM: [
        {
          tag: "pre.md-html",
          priority: 60,
          getAttrs: (dom) => ({ html: (dom as HTMLElement).textContent ?? "" }),
        },
      ],
    },
    /** Source with no visual equivalent: link reference and footnote definitions. */
    source_block: {
      group: "block",
      atom: true,
      attrs: {
        sid,
        source: { default: "" },
        kind: { default: "linkdef" as "linkdef" | "footnote" },
      },
      toDOM: (node) => [
        "pre",
        { class: "md-source", "data-kind": node.attrs.kind },
        node.attrs.source,
      ],
      parseDOM: [
        {
          tag: "pre.md-source",
          priority: 60,
          getAttrs: (dom) => ({
            source: (dom as HTMLElement).textContent ?? "",
            kind: (dom as HTMLElement).dataset.kind ?? "linkdef",
          }),
        },
      ],
    },

    table: {
      content: "table_row+",
      group: "block",
      tableRole: "table",
      isolating: true,
      attrs: { sid },
      parseDOM: [{ tag: "table" }],
      toDOM: () => ["table", ["tbody", 0]],
    },
    table_row: {
      content: "(table_cell | table_header)*",
      tableRole: "row",
      // Cells are isolating textblocks, so the gaps between them would pass as gap cursor spots.
      allowGapCursor: false,
      attrs: { sid },
      parseDOM: [{ tag: "tr" }],
      toDOM: () => ["tr", 0],
    },
    table_header: cellSpec("th", "header_cell"),
    table_cell: cellSpec("td", "cell"),

    text: { group: "inline" },
    /** A newline inside a paragraph. Shown as a line break, written back as a newline. */
    soft_break: {
      group: "inline",
      inline: true,
      selectable: false,
      toDOM: () => ["br", { "data-soft": "" }],
      parseDOM: [{ tag: "br[data-soft]", priority: 60 }],
    },
    /** `markup` is the source of the break: two or more spaces, a backslash, or a `<br>` tag. */
    hard_break: {
      group: "inline",
      inline: true,
      selectable: false,
      attrs: { markup: { default: "\\" } },
      toDOM: () => ["br"],
      parseDOM: [{ tag: "br" }],
    },
    /** `html` holds the original tag when the image came from an `<img>` element. */
    image: {
      group: "inline",
      inline: true,
      draggable: true,
      attrs: {
        src: { default: "" },
        alt: { default: "" },
        title: { default: null as string | null },
        width: { default: null as string | null },
        height: { default: null as string | null },
        html: { default: null as string | null },
        /** `ref` for `![alt][label]`, `![alt][]` and `![alt]`; see the link mark for `ref`. */
        kind: { default: "inline" as "inline" | "ref" },
        /** Reference label for `![alt][label]`, `""` for `![alt][]`, null otherwise. */
        ref: { default: null as string | null },
        /** For `inline`, the `(src "title")` part as written; see the link mark. */
        markup: { default: null as string | null },
      },
      toDOM: (node) => {
        const { src, alt, title, width, height } = node.attrs;
        return [
          "img",
          { src, alt, ...(title && { title }), ...(width && { width }), ...(height && { height }) },
        ];
      },
      parseDOM: [
        {
          tag: "img[src]",
          getAttrs: (dom) => {
            const img = dom as HTMLElement;
            return {
              src: writableUrl(img.getAttribute("src") ?? ""),
              alt: writableAlt(img.getAttribute("alt") ?? ""),
              title: img.getAttribute("title"),
              width: img.getAttribute("width"),
              height: img.getAttribute("height"),
            };
          },
        },
      ],
    },
    math_inline: {
      group: "inline",
      inline: true,
      atom: true,
      attrs: { tex: { default: "" }, delim: { default: "$" } },
      toDOM: (node) => ["code", { class: "md-math-inline" }, node.attrs.tex],
      parseDOM: [
        {
          tag: "code.md-math-inline",
          priority: 60,
          getAttrs: (dom) => ({ tex: (dom as HTMLElement).textContent ?? "" }),
        },
      ],
    },
    /** Inline HTML with no mark equivalent (comments, unpaired or unknown tags). */
    html_inline: {
      group: "inline",
      inline: true,
      atom: true,
      attrs: { html: { default: "" } },
      toDOM: (node) => ["code", { class: "md-html-inline" }, node.attrs.html],
      parseDOM: [
        {
          tag: "code.md-html-inline",
          priority: 60,
          getAttrs: (dom) => ({ html: (dom as HTMLElement).textContent ?? "" }),
        },
      ],
    },
    footnote_ref: {
      group: "inline",
      inline: true,
      atom: true,
      attrs: { label: { default: "" } },
      toDOM: (node) => [
        "sup",
        { class: "md-footnote-ref", "data-label": node.attrs.label },
        node.attrs.label,
      ],
      parseDOM: [
        {
          tag: "sup.md-footnote-ref",
          getAttrs: (dom) => ({ label: (dom as HTMLElement).dataset.label ?? "" }),
        },
      ],
    },
  },
  marks: {
    /**
     * kind: `inline` [t](u), `ref` [t][label], `autolink` <u>, `bare` a linkified URL.
     * For `ref`, `ref` is the label of `[t][label]`, `""` for `[t][]` and null for `[t]`.
     * For `inline`, `markup` is the `(u "title")` part as written, kept while it still says
     * `href` and `title`.
     *
     * `inside`, here and in the emphasis marks: see `nesting.ts`.
     */
    link: {
      attrs: {
        href: { default: "" },
        title: { default: null as string | null },
        kind: { default: "inline" as "inline" | "ref" | "autolink" | "bare" },
        ref: { default: null as string | null },
        markup: { default: null as string | null },
        inside: { default: null as string | null },
      },
      inclusive: false,
      parseDOM: [
        {
          tag: "a[href]",
          getAttrs: linkAttrs,
        },
      ],
      toDOM: (mark) => [
        "a",
        {
          href: mark.attrs.href,
          ...(mark.attrs.title && { title: mark.attrs.title }),
          rel: "noopener noreferrer",
        },
        0,
      ],
    },
    em: {
      attrs: { markup: { default: "*" as "*" | "_" }, inside: { default: null as string | null } },
      parseDOM: [{ tag: "i" }, { tag: "em" }, { style: "font-style=italic" }],
      toDOM: () => ["em", 0],
    },
    strong: {
      attrs: {
        markup: { default: "**" as "**" | "__" },
        inside: { default: null as string | null },
      },
      parseDOM: [
        { tag: "strong" },
        { tag: "b" },
        { style: "font-weight", getAttrs: (v) => /^(bold(er)?|[6-9]\d{2})$/.test(v) && null },
      ],
      toDOM: () => ["strong", 0],
    },
    strike: {
      attrs: {
        markup: { default: "~~" as "~~" | "~" },
        inside: { default: null as string | null },
      },
      parseDOM: [{ tag: "s" }, { tag: "del" }, { style: "text-decoration=line-through" }],
      toDOM: () => ["s", 0],
    },
    /** A paired inline HTML element such as <kbd>, <sub>, <sup>, <u>, <mark>. */
    html_tag: {
      attrs: { tag: {}, open: {}, close: {} },
      excludes: "",
      toDOM: (mark) => [mark.attrs.tag, 0],
    },
    /**
     * Emphasis may wrap code (`**\`x\`**`), so code does not exclude it. `markup` is the span as
     * written (backticks and padding included), "" for new code.
     */
    code: {
      attrs: { markup: { default: "" } },
      parseDOM: [{ tag: "code" }],
      toDOM: () => ["code", 0],
    },
    /** Text that came from an escape or entity (`\$`, `&copy;`); `src` is its source. */
    literal: {
      attrs: { src: {} },
      inclusive: false,
      excludes: "literal",
      toDOM: () => ["span", 0],
    },
  },
});

export type MdSchema = typeof schema;

/** Tags kept as the `html_tag` mark. Everything else becomes `html_inline` / `html_block`. */
export const INLINE_HTML_TAGS = new Set([
  "abbr",
  "b",
  "big",
  "cite",
  "del",
  "dfn",
  "em",
  "i",
  "ins",
  "kbd",
  "mark",
  "q",
  "s",
  "samp",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "u",
  "var",
]);
