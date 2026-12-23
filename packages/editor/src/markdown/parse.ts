import type { Token } from "markdown-it";
import type { Attrs, Node, NodeType } from "prosemirror-model";
import { type AlertKind, type CellAlign, schema } from "../schema.ts";
import { inlineNodes } from "./inline-parse.ts";
import { LineIndex } from "./lines.ts";
import { md } from "./md.ts";
import { type BlockRecord, lineAt, type ParseEnv, type SourceMap } from "./source.ts";

export interface ParsedDocument {
  doc: Node;
  source: SourceMap;
}

const { nodes } = schema;

/** Block ids are unique across documents, so pasting between tabs never mixes up records. */
let nextSid = 1;

const ALERT = /^\[!(note|tip|important|warning|caution)\][ \t]*$/i;
/** A line closing a frontmatter (`m`: anywhere in a text). */
export const FRONTMATTER_CLOSE = /^(?:---|\.\.\.)[ \t]*$/m;

/** The YAML block opening the file: a `---` line up to the next `---` or `...` line. */
export function findFrontmatter(lines: LineIndex): SourceMap["frontmatter"] {
  if (lines.count < 2 || lines.content(0).trimEnd() !== "---") return null;
  for (let line = 1; line < lines.count; line++) {
    if (!FRONTMATTER_CLOSE.test(lines.content(line))) continue;
    const value: string[] = [];
    for (let i = 0; i <= line; i++) value.push(lines.content(i));
    return { value: value.join("\n"), end: line + 1 };
  }
  return null;
}

function withoutFinalNewline(text: string): string {
  return text.endsWith("\n") ? text.slice(0, -1) : text;
}

function cellAlign(token: Token): CellAlign {
  const style = String(token.attrGet("style") ?? "");
  const found = /text-align:\s*(left|center|right)/.exec(style);
  return (found?.[1] as CellAlign | undefined) ?? null;
}

/** Removes a leading marker (an alert's) from the first text token of an inline token. */
function stripLeadingText(inline: Token, pattern: RegExp): RegExpExecArray | null {
  const children = inline.children ?? [];
  const first = children[0];
  if (first?.type !== "text") return null;
  const found = pattern.exec(first.content);
  if (!found) return null;
  first.content = first.content.slice(found[0].length);
  if (!first.content) {
    children.shift();
    if (children[0]?.type === "softbreak") children.shift();
  }
  return found;
}

class BlockBuilder {
  private pos = 0;
  private readonly tokens: Token[];
  private readonly lineOffset: number;
  private readonly source: SourceMap;
  private readonly assignSids: boolean;

  constructor(tokens: Token[], lineOffset: number, source: SourceMap, assignSids: boolean) {
    this.tokens = tokens;
    this.lineOffset = lineOffset;
    this.source = source;
    this.assignSids = assignSids;
  }

  /** Blocks up to the closing token of the current container (or the end). */
  blocks(parent: BlockRecord | null): Node[] {
    const out: Node[] = [];
    const siblings = parent ? parent.children : this.source.top;
    while (this.pos < this.tokens.length) {
      const token = this.tokens[this.pos] as Token;
      if (token.nesting === -1) break;
      const prev = siblings[siblings.length - 1] ?? null;
      const node = this.block(token, parent, prev);
      if (node) out.push(node);
    }
    return out;
  }

  /**
   * Starts the record of a block. Its node is a stand-in of the right type and attributes until
   * `finish` (container prefixes may be needed while its children are built).
   */
  private record(
    token: Token,
    parent: BlockRecord | null,
    prev: BlockRecord | null,
    type: NodeType,
    attrs: Attrs = {},
  ): BlockRecord {
    const map = token.map ?? [0, 1];
    const record: BlockRecord = {
      node: type.create(attrs),
      parent,
      prev,
      start: map[0] + this.lineOffset,
      end: map[1] + this.lineOffset,
      children: [],
    };
    (parent ? parent.children : this.source.top).push(record);
    return record;
  }

  private finish(record: BlockRecord, content?: Node[] | Node | null): Node {
    const sid = this.assignSids ? nextSid++ : null;
    const node = record.node.type.create({ ...record.node.attrs, sid }, content);
    record.node = node;
    if (sid !== null) this.source.records.set(sid, record);
    return node;
  }

  private leaf(
    token: Token,
    parent: BlockRecord | null,
    prev: BlockRecord | null,
    type: NodeType,
    attrs: Attrs,
    content?: Node[] | Node | null,
  ): Node {
    this.pos++;
    return this.finish(this.record(token, parent, prev, type, attrs), content);
  }

  private inline(): Node[] {
    const inline = this.tokens[this.pos + 1] as Token;
    return inlineNodes(inline.children ?? []);
  }

  private block(token: Token, parent: BlockRecord | null, prev: BlockRecord | null): Node | null {
    switch (token.type) {
      case "paragraph_open": {
        const content = this.inline();
        this.pos += 2;
        return this.leaf(token, parent, prev, nodes.paragraph, {}, content);
      }
      case "heading_open": {
        const content = this.inline();
        const setext = token.markup === "=" || token.markup === "-";
        this.pos += 2;
        return this.leaf(
          token,
          parent,
          prev,
          nodes.heading,
          {
            level: Number(token.tag.slice(1)),
            style: setext ? "setext" : "atx",
          },
          content,
        );
      }
      case "code_block":
        return this.leaf(
          token,
          parent,
          prev,
          nodes.code_block,
          { info: "", fence: null },
          this.codeText(token.content),
        );
      case "fence":
        return this.fence(token, parent, prev);
      case "math_block":
        return this.leaf(token, parent, prev, nodes.math_block, { tex: token.content });
      case "hr": {
        const line = (token.map?.[0] ?? 0) + this.lineOffset;
        const markup = lineAt(this.source, parent, line).rest.trim();
        return this.leaf(token, parent, prev, nodes.horizontal_rule, { markup });
      }
      case "html_block":
        return this.leaf(token, parent, prev, nodes.html_block, {
          html: this.htmlText(token, parent),
        });
      case "reference_definition":
        return this.leaf(token, parent, prev, nodes.source_block, {
          kind: "linkdef",
          source: this.sourceText(token, parent),
        });
      case "footnote_definition":
        return this.leaf(token, parent, prev, nodes.source_block, {
          kind: "footnote",
          source: token.content,
        });
      case "blockquote_open":
        return this.blockquote(token, parent, prev);
      case "bullet_list_open":
      case "ordered_list_open":
        return this.list(token, parent, prev);
      case "table_open":
        return this.table(token, parent, prev);
      default:
        this.skip();
        return null;
    }
  }

  /** Skips a token, or a whole container if it opens one. */
  private skip(): void {
    let depth = 0;
    do {
      depth += (this.tokens[this.pos] as Token).nesting;
      this.pos++;
    } while (depth > 0 && this.pos < this.tokens.length);
  }

  private codeText(content: string): Node[] {
    const text = withoutFinalNewline(content);
    return text ? [schema.text(text)] : [];
  }

  private sourceText(token: Token, parent: BlockRecord | null): string {
    const [from, to] = token.map ?? [0, 0];
    const lines: string[] = [];
    // Indentation inside a definition means nothing, so it is not part of what it says.
    for (let line = from; line < to; line++)
      lines.push(lineAt(this.source, parent, line + this.lineOffset).rest.replace(/^[ \t]+/, ""));
    return lines.join("\n");
  }

  /**
   * The lines of an HTML block inside its container, tabs only partly inside it as spaces.
   * markdown-it's own content keeps such tabs, and can start inside a list marker.
   */
  private htmlText(token: Token, parent: BlockRecord | null): string {
    const [from, to] = token.map ?? [0, 0];
    const lines: string[] = [];
    for (let line = from; line < to; line++)
      lines.push(lineAt(this.source, parent, line + this.lineOffset).rest);
    return lines.join("\n");
  }

  private fence(token: Token, parent: BlockRecord | null, prev: BlockRecord | null): Node {
    const language = token.info.trim().split(/\s/, 1)[0];
    if (language === "mermaid") {
      return this.leaf(token, parent, prev, nodes.mermaid, {
        code: withoutFinalNewline(token.content),
        info: token.info,
        fence: token.markup,
      });
    }
    return this.leaf(
      token,
      parent,
      prev,
      nodes.code_block,
      { info: token.info, fence: token.markup },
      this.codeText(token.content),
    );
  }

  private blockquote(token: Token, parent: BlockRecord | null, prev: BlockRecord | null): Node {
    this.pos++;
    const record = this.record(token, parent, prev, nodes.blockquote, { alert: this.alert(token) });
    const children = this.blocks(record);
    this.pos++;
    return this.finish(record, children.length ? children : nodes.paragraph.create());
  }

  /** Detects `> [!NOTE]` and removes the marker line from the first paragraph. */
  private alert(quote: Token): AlertKind | null {
    const open = this.tokens[this.pos] as Token;
    const inline = this.tokens[this.pos + 1] as Token;
    if (open.type !== "paragraph_open" || open.map?.[0] !== quote.map?.[0]) return null;
    const found = stripLeadingText(inline, ALERT);
    if (!found) return null;
    if (inline.children?.length) {
      if (open.map) open.map = [open.map[0] + 1, open.map[1]];
    } else this.pos += 3;
    return (found[1] as string).toLowerCase() as AlertKind;
  }

  private list(token: Token, parent: BlockRecord | null, prev: BlockRecord | null): Node {
    const ordered = token.type === "ordered_list_open";
    const tight = this.isTight(token);
    const attrs = ordered
      ? { start: Number(token.attrGet("start") ?? 1), delim: token.markup, tight }
      : { marker: token.markup, tight };
    const record = this.record(
      token,
      parent,
      prev,
      ordered ? nodes.ordered_list : nodes.bullet_list,
      attrs,
    );
    this.pos++;
    const items: Node[] = [];
    while (this.pos < this.tokens.length && (this.tokens[this.pos] as Token).nesting !== -1) {
      const item = this.tokens[this.pos] as Token;
      const itemPrev = record.children[record.children.length - 1] ?? null;
      items.push(this.listItem(item, record, itemPrev));
    }
    this.pos++;
    const last = record.children[record.children.length - 1];
    if (last) record.end = last.end;
    return this.finish(record, items);
  }

  private isTight(list: Token): boolean {
    for (let i = this.pos + 1; i < this.tokens.length; i++) {
      const token = this.tokens[i] as Token;
      if (token.level <= list.level) break;
      if (token.type === "paragraph_open" && token.level === list.level + 2) return token.hidden;
    }
    return true;
  }

  private listItem(token: Token, parent: BlockRecord, prev: BlockRecord | null): Node {
    this.pos++;
    const record = this.record(token, parent, prev, nodes.list_item, {
      checked: this.taskBox(token),
    });
    const children = this.blocks(record);
    this.pos++;
    if (children[0]?.type !== nodes.paragraph) children.unshift(nodes.paragraph.create());
    const last = record.children[record.children.length - 1];
    record.end = Math.max(last?.end ?? 0, record.start + 1);
    return this.finish(record, children);
  }

  /** `- [ ]` / `- [x]`, already taken off the item's first paragraph (see `taskBoxes`). */
  private taskBox(item: Token): boolean | null {
    return (item.meta?.checked as boolean | undefined) ?? null;
  }

  private table(token: Token, parent: BlockRecord | null, prev: BlockRecord | null): Node {
    const record = this.record(token, parent, prev, nodes.table);
    const rows: Node[] = [];
    this.pos++;
    while (this.pos < this.tokens.length) {
      const current = this.tokens[this.pos] as Token;
      if (current.type === "table_close") break;
      if (current.type === "tr_open") {
        const rowPrev = record.children[record.children.length - 1] ?? null;
        rows.push(this.row(current, record, rowPrev));
      } else this.pos++;
    }
    this.pos++;
    return this.finish(record, rows);
  }

  private row(token: Token, parent: BlockRecord, prev: BlockRecord | null): Node {
    const record = this.record(token, parent, prev, nodes.table_row);
    const cells: Node[] = [];
    this.pos++;
    while ((this.tokens[this.pos] as Token).type !== "tr_close") {
      const open = this.tokens[this.pos] as Token;
      const type = open.type === "th_open" ? nodes.table_header : nodes.table_cell;
      cells.push(type.create({ align: cellAlign(open) }, this.inline()));
      this.pos += 3;
    }
    this.pos++;
    return this.finish(record, cells);
  }
}

export interface ParseOptions {
  /** Give blocks ids and records. Off for throwaway parses (checking serializer output). */
  records?: boolean;
  /** Link definitions and footnotes from elsewhere in the document. */
  env?: ParseEnv;
  /** False for text that does not open a file, so has no frontmatter or byte order mark. */
  opensFile?: boolean;
}

/** Parses markdown into a document and the source map that lets it be written back unchanged. */
export function parseMarkdown(text: string, options: ParseOptions = {}): ParsedDocument {
  const bom = options.opensFile !== false && text.charCodeAt(0) === 0xfeff;
  const lines = new LineIndex(text, bom);
  const frontmatter = options.opensFile === false ? null : findFrontmatter(lines);
  const bodyLine = frontmatter?.end ?? 0;
  // Parsing adds the definitions it reads to the env, and the caller's must stay as they were:
  // the given references are only looked up (through the prototype), never copied.
  const given = options.env;
  const env: ParseEnv = {
    ...given,
    references: given?.references && Object.create(given.references),
    footnotes: given?.footnotes && new Set(given.footnotes),
  };
  const tokens = md.parse(text.slice(lines.starts[bodyLine]), env);
  const source: SourceMap = { lines, records: new Map(), top: [], frontmatter, env };
  const builder = new BlockBuilder(tokens, bodyLine, source, options.records ?? true);
  const content = builder.blocks(null);
  const doc = nodes.doc.create(
    { frontmatter: frontmatter?.value ?? null },
    content.length ? content : nodes.paragraph.create(),
  );
  return { doc, source };
}
