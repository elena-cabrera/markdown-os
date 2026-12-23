import { Fragment, type Node } from "prosemirror-model";
import { schema, writableStart } from "../schema.ts";
import {
  canFollow,
  closesWithQuoteLine,
  oneLineMath,
  quoteClosing,
  takesMathLines,
} from "./adjacency.ts";
import { writableTex } from "./equal.ts";
import { fencedCode } from "./fence.ts";
import { type InlineContext, inlineMarkdown } from "./inline-serialize.ts";
import { lineFeeds } from "./lines.ts";
import { plainInline, withoutMarks } from "./plain.ts";
import { expectedReading, rawForms, readsAs, writesNothing } from "./reading.ts";
import type { ParseEnv } from "./source.ts";

/**
 * Markdown for a block in one fixed style that does not depend on where the block was or what
 * surrounds it: every block apart from its siblings by a blank line, but in a list markdown can
 * write tight (see `writableTight`), every line of a container prefixed, code fenced, text
 * escaped as far as it goes. Each leaf takes the first of these that reads back as it, alone:
 *  1. its text and marks;
 *  2. without one kind of them: strikethrough, emphasis, strong emphasis or links;
 *  3. without emphasis and strikethrough, then without links either;
 *  4. plain text (`plain.ts`): no marks; images and HTML tags kept, math as its TeX, footnote
 *     references as `[^label]` and inline HTML that is no tag as its source, all as text.
 *     Escaping writes any text; a tag, or an image with its URL as markdown holds it
 *     (`destinations.ts`), reads as itself.
 * Raw HTML and definitions are written as their source when it reads as them alone, else as
 * paragraph text.
 * With `plain` set every other leaf takes step 4. That each leaf reads as itself does not make
 * the block do: how its blocks sit together rests on the rules of `adjacency.ts`, and the
 * tests check them over the corpus and the fuzz suite.
 */
export interface CanonicalOptions {
  env: ParseEnv;
  notes: ReadonlySet<string>;
  plain: boolean;
}

/** Markdown for a block and the block it reads as: the one given, less what it had to give up. */
export interface Canonical {
  markdown: string | null;
  node: Node;
}

/** A list item, written once the list knows whether it is tight (blocks apart by `sep`). */
interface ItemParts {
  markdown: (sep: string) => string;
  node: Node;
}

const BULLETS = ["-", "*", "+"];
const DELIMS = [".", ")"];
const DELIMITER: Record<string, string> = { left: ":---", center: ":---:", right: "---:" };
const EMPHASIS = ["em", "strong", "strike"];
const MARK_STEPS: readonly (readonly string[])[] = [
  [],
  ...[...EMPHASIS, "link"].map((name) => [name]),
  EMPHASIS,
  [...EMPHASIS, "link"],
];

/**
 * The marker for a list beside lists written with `avoid` (which it would merge with), the one
 * before it first. An ordered list between two others with both delimiters takes the one the
 * list before it has not: the list after it, next to be read, then changes its own.
 */
export function freeMarker(list: Node, avoid: readonly (string | null)[]): string {
  const choices = list.type.name === "bullet_list" ? BULLETS : DELIMS;
  return (
    choices.find((choice) => !avoid.includes(choice)) ??
    (choices.find((choice) => choice !== avoid[0]) as string)
  );
}

function mermaidInfo(info: string): string {
  return /^\s*mermaid(?:\s|$)/.test(info) ? info : "mermaid";
}

/**
 * Blocks of an item apart by `sep`. With no blank line between them, a quote a block ends in is
 * closed by a bare `>` line when the next block would go on in it (see `closesWithQuoteLine`).
 */
function joined(blocks: readonly Canonical[], sep: string): string {
  let out = "";
  blocks.forEach((block, i) => {
    const prev = blocks[i - 1];
    if (prev) {
      const open =
        sep === "\n" && closesWithQuoteLine(prev.node) && !canFollow(prev.node, block.node);
      const closing = open ? quoteClosing(prev.markdown as string) : null;
      out += closing === null ? sep : `\n${closing}\n`;
    }
    out += block.markdown;
  });
  return out;
}

class Writer {
  private readonly options: CanonicalOptions;

  constructor(options: CanonicalOptions) {
    this.options = options;
  }

  /**
   * The first step of `node` whose markdown, made by `write`, reads as that step does when
   * `reads` checks it alone; plain text if none does.
   */
  private firstReading(
    node: Node,
    write: (step: Node) => string,
    reads: (markdown: string, step: Node) => boolean,
  ): Canonical {
    if (!this.options.plain) {
      for (const names of MARK_STEPS) {
        const step = withoutMarks(node, names);
        if (names.length && step === node) continue;
        const markdown = write(step);
        if (reads(markdown, step)) return { markdown, node: step };
      }
    }
    const plain = plainInline(node);
    return { markdown: write(plain), node: plain };
  }

  private readsAlone = (markdown: string, node: Node): boolean => {
    const expected = expectedReading(node, this.options.notes);
    return !expected || readsAs(markdown, [expected], this.options.env);
  };

  private inline(node: Node, context: InlineContext): string {
    return inlineMarkdown(node, context, 2, this.options.env);
  }

  private paragraph(node: Node): Canonical {
    return this.firstReading(node, (step) => this.inline(step, "block"), this.readsAlone);
  }

  private heading(node: Node): Canonical {
    const hashes = "#".repeat(node.attrs.level);
    const write = (step: Node) => {
      const content = this.inline(step, "heading");
      return content ? `${hashes} ${content}` : hashes;
    };
    return this.firstReading(node, write, this.readsAlone);
  }

  /**
   * Raw HTML or a definition: the first way to write its source that reads as it alone, else
   * its text. Plain text keeps it too, as it shows nothing that could be lost.
   */
  private raw(node: Node): Canonical {
    const markdown = rawForms(node).find((form) => this.readsAlone(form, node));
    if (markdown !== undefined) return { markdown, node };
    const plain = plainInline(node);
    return { markdown: this.inline(plain, "block"), node: plain };
  }

  private table(node: Node): Canonical {
    const lines: string[] = [];
    const rows: Node[] = [];
    node.forEach((row, _offset, index) => {
      const cells = this.cells(row, (cell) => this.cell(cell));
      rows.push(row.copy(Fragment.from(cells.map((cell) => cell.node))));
      lines.push(`|${cells.map((cell) => ` ${cell.markdown} `).join("|")}|`);
      if (index === 0) {
        const delimiters = this.cells(row, (cell) => DELIMITER[cell.attrs.align ?? ""] ?? "---");
        lines.push(`|${delimiters.map((cell) => ` ${cell} `).join("|")}|`);
      }
    });
    return { markdown: lines.join("\n"), node: node.copy(Fragment.from(rows)) };
  }

  private cells<T>(row: Node, map: (cell: Node) => T): T[] {
    const out: T[] = [];
    row.forEach((cell) => {
      out.push(map(cell));
    });
    return out;
  }

  private cell(cell: Node): Canonical {
    return this.firstReading(cell, (step) => this.inline(step, "cell"), this.cellReads);
  }

  /** Whether `markdown` reads as `cell` in a table of its own, as the cell of its header. */
  private cellReads = (markdown: string, cell: Node): boolean => {
    const header = schema.nodes.table_header.create(cell.attrs, cell.content);
    const table = schema.nodes.table.create(null, schema.nodes.table_row.create(null, header));
    const expected = expectedReading(table, this.options.notes) as Node;
    const delimiter = DELIMITER[cell.attrs.align ?? ""] ?? "---";
    return readsAs(`| ${markdown} |\n| ${delimiter} |`, [expected], this.options.env);
  };

  private blockquote(node: Node): Canonical {
    const children = this.children(node, 0);
    const parts = children.flatMap((child) => (child.markdown === null ? [] : [child.markdown]));
    if (node.attrs.alert) parts.unshift(`[!${(node.attrs.alert as string).toUpperCase()}]`);
    const markdown = parts
      .join("\n\n")
      .split("\n")
      .map((line) => (line === "" ? ">" : `> ${line}`))
      .join("\n");
    return { markdown, node: this.rebuilt(node, children) };
  }

  private list(node: Node, marker: string): Canonical {
    const ordered = node.type.name === "ordered_list";
    const start = writableStart(node.attrs.start);
    const items: ItemParts[] = [];
    node.forEach((item, _offset, index) => {
      items.push(this.item(item, ordered ? `${writableStart(start + index)}${marker}` : marker));
    });
    const written = this.rebuilt(node, items);
    // Tight when markdown can hold it so (see `writableTight`), blocks apart by a blank line if not.
    const sep = expectedReading(written, this.options.notes)?.attrs.tight ? "\n" : "\n\n";
    return { markdown: items.map((item) => item.markdown(sep)).join(sep), node: written };
  }

  private item(node: Node, marker: string): ItemParts {
    const checked = node.attrs.checked as boolean | null;
    const box = checked === null ? "" : checked ? "[x]" : "[ ]";
    const first = this.block(node.firstChild as Node, null);
    const line = [box, first.markdown ?? ""].filter(Boolean).join(" ");
    const rest = this.children(node, 1, line ? null : marker);
    const body = rest.filter((child) => child.markdown !== null);
    const indent = " ".repeat(marker.length + 1);
    // An item that opens blank writes its next block on the marker line, so that it can end a
    // paragraph above (see `startsWithText`), unless that is a rule (`- ***` is one rule).
    const next = body[0]?.node;
    const onLine = !line && !!next && next.type.name !== "horizontal_rule";
    const markdown = (sep: string) => {
      const blocks = joined(body, sep);
      const text = line
        ? blocks
          ? `${line}${sep}${blocks}`
          : line
        : onLine || !blocks
          ? blocks
          : `\n${blocks}`;
      return text
        .split("\n")
        .map((part, i) => (i === 0 ? (part ? `${marker} ${part}` : marker) : part && indent + part))
        .join("\n");
    };
    return { markdown, node: this.rebuilt(node, [first, ...rest]) };
  }

  /** `node` with the children it was written with. */
  private rebuilt(node: Node, children: readonly { node: Node }[]): Node {
    return node.copy(Fragment.from(children.map((child) => child.node)));
  }

  /**
   * Children of a container from `from` on, lists kept apart by marker. The first one written
   * goes on the line of the item marker `opening`, if given: a list there takes another marker
   * (`- - -` is a rule).
   */
  private children(node: Node, from: number, opening: string | null = null): Canonical[] {
    const out: Canonical[] = [];
    let prevMarker: string | null = null;
    let prev: Node | null = null;
    node.forEach((child, _offset, index) => {
      if (index < from) return;
      const avoid = prev ? (prev.type === child.type ? [prevMarker] : []) : [opening];
      const marker = child.type.name.endsWith("_list") ? freeMarker(child, avoid) : null;
      const oneLine =
        child.type.name === "math_block" && prev && takesMathLines(prev)
          ? oneLineMath(child)
          : null;
      const written = oneLine ? { markdown: oneLine, node: child } : this.block(child, marker);
      out.push(written);
      if (written.markdown !== null) {
        prevMarker = marker;
        prev = child;
      }
    });
    return out;
  }

  block(node: Node, marker: string | null): Canonical {
    switch (node.type.name) {
      case "paragraph":
        return expectedReading(node, this.options.notes)
          ? this.paragraph(node)
          : { markdown: null, node };
      case "heading":
        return this.heading(node);
      case "code_block":
        return { markdown: fencedCode(lineFeeds(node.textContent), node.attrs.info, "```"), node };
      case "mermaid":
        return {
          markdown: fencedCode(lineFeeds(node.attrs.code), mermaidInfo(node.attrs.info), "```"),
          node,
        };
      case "math_block": {
        const tex = writableTex(node.attrs.tex);
        return { markdown: tex ? `$$\n${tex}\n$$` : "$$\n$$", node };
      }
      case "horizontal_rule":
        return { markdown: "***", node };
      case "html_block":
      case "source_block":
        return writesNothing(node) ? { markdown: null, node } : this.raw(node);
      case "blockquote":
        return this.blockquote(node);
      case "bullet_list":
      case "ordered_list":
        return this.list(node, marker ?? freeMarker(node, []));
      case "table":
        return this.table(node);
      default:
        return { markdown: null, node };
    }
  }
}

/**
 * A top-level block in the canonical style (see `CanonicalOptions`). A list takes `marker`
 * (see `freeMarker`).
 */
export function canonicalMarkdown(
  node: Node,
  marker: string | null,
  options: CanonicalOptions,
): Canonical {
  return new Writer(options).block(node, marker);
}
