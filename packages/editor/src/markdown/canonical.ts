import { Fragment, type Node } from "prosemirror-model";
import { schema } from "../schema.ts";
import { writableTex } from "./equal.ts";
import { fencedCode } from "./fence.ts";
import { type InlineContext, inlineMarkdown } from "./inline-serialize.ts";
import { plainInline, withoutMarks } from "./plain.ts";
import { expectedReading, rawForms, readsAs } from "./reading.ts";
import type { ParseEnv } from "./source.ts";

/**
 * Markdown for a block in one fixed style that does not depend on where the block was or what
 * surrounds it: every block apart from its siblings by a blank line, every line of a container
 * prefixed, code fenced, text escaped as far as it goes. Each leaf takes the first of these
 * that reads back as it, alone:
 *  1. its text and marks;
 *  2. without emphasis and strikethrough;
 *  3. without links either;
 *  4. plain text (`plain.ts`): no marks, atoms and HTML tags as the text they show, raw HTML
 *     and definitions as paragraph text. Only text a reader sees is left, and escaping writes
 *     any text.
 * With `plain` set every leaf takes step 4: that output is right by construction, which the
 * tests check over the corpus.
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

const BULLETS = ["-", "*", "+"];
const DELIMS = [".", ")"];
const DELIMITER: Record<string, string> = { left: ":---", center: ":---:", right: "---:" };
const EMPHASIS = ["em", "strong", "strike"];
const MARK_STEPS: readonly (readonly string[])[] = [[], EMPHASIS, [...EMPHASIS, "link"]];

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
   * its text.
   */
  private raw(node: Node): Canonical {
    if (!this.options.plain) {
      const markdown = rawForms(node).find((form) => this.readsAlone(form, node));
      if (markdown !== undefined) return { markdown, node };
    }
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
    const head = node.type.name === "ordered_list" ? `${node.attrs.start}${marker}` : marker;
    const items: Canonical[] = [];
    node.forEach((item) => {
      items.push(this.item(item, head));
    });
    return {
      markdown: items.map((item) => item.markdown).join("\n\n"),
      node: this.rebuilt(node, items),
    };
  }

  private item(node: Node, marker: string): Canonical {
    const checked = node.attrs.checked as boolean | null;
    const box = checked === null ? "" : checked ? "[x]" : "[ ]";
    const first = this.block(node.firstChild as Node, null);
    const line = [box, first.markdown ?? ""].filter(Boolean).join(" ");
    const rest = this.children(node, 1);
    const body = rest.flatMap((child) => (child.markdown === null ? [] : [child.markdown]));
    const blocks = body.join("\n\n");
    // An item can open with one blank line only: its next block comes right under the marker.
    const text = line ? (blocks ? `${line}\n\n${blocks}` : line) : blocks ? `\n${blocks}` : "";
    const indent = " ".repeat(marker.length + 1);
    const markdown = text
      .split("\n")
      .map((part, i) => (i === 0 ? (part ? `${marker} ${part}` : marker) : part && indent + part))
      .join("\n");
    return { markdown, node: this.rebuilt(node, [first, ...rest]) };
  }

  /** `node` with the children it was written with. */
  private rebuilt(node: Node, children: readonly Canonical[]): Node {
    return node.copy(Fragment.from(children.map((child) => child.node)));
  }

  /** Children of a container from `from` on, lists kept apart by marker. */
  private children(node: Node, from: number): Canonical[] {
    const out: Canonical[] = [];
    let prevMarker: string | null = null;
    let prev: Node | null = null;
    node.forEach((child, _offset, index) => {
      if (index < from) return;
      const avoid = prev?.type === child.type ? [prevMarker] : [];
      const marker = child.type.name.endsWith("_list") ? freeMarker(child, avoid) : null;
      const written = this.block(child, marker);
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
        return { markdown: fencedCode(node.textContent, node.attrs.info, "```"), node };
      case "mermaid":
        return { markdown: fencedCode(node.attrs.code, mermaidInfo(node.attrs.info), "```"), node };
      case "math_block": {
        const tex = writableTex(node.attrs.tex);
        return { markdown: tex ? `$$\n${tex}\n$$` : "$$\n$$", node };
      }
      case "horizontal_rule":
        return { markdown: "***", node };
      case "html_block":
      case "source_block":
        return this.raw(node);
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
