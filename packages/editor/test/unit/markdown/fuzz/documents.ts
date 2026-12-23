/** Random documents built from the schema, as the editor could produce them with no markdown behind. */
import type { Mark, Node } from "prosemirror-model";
import { schema } from "../../../../src/schema.ts";
import { int, pick, type Rng } from "./random.ts";

const { nodes, marks } = schema;
const CHARS = Array.from("abc xyz*_`[]()<>#!|\\$&~-+=.:;'\"\t1é😀");
const TEXTS = [
  "hello",
  "a*b",
  "_x_",
  "1. no",
  "# no",
  "- no",
  "> no",
  "+",
  "|",
  "\\",
  "$",
  "$$",
  "`",
  "**",
  "<b>",
  "&amp;",
  "[a]",
  "http://e.co",
  "www.e.co",
  "x@y.zz",
  "  ",
  "\t",
  "~~",
  "[^1]",
  "!",
  "  lead",
  "trail  ",
];

function text(rng: Rng): string {
  if (rng() < 0.5) return pick(rng, TEXTS);
  return Array.from({ length: 1 + int(rng, 8) }, () => pick(rng, CHARS)).join("");
}

function markSet(rng: Rng): readonly Mark[] {
  const out: Mark[] = [];
  if (rng() < 0.12) out.push(marks.em.create({ markup: pick(rng, ["*", "_"]) }));
  if (rng() < 0.12) out.push(marks.strong.create({ markup: pick(rng, ["**", "__"]) }));
  if (rng() < 0.1) out.push(marks.strike.create());
  if (rng() < 0.12) out.push(marks.code.create());
  if (rng() < 0.12) {
    const href = pick(rng, ["/a", "http://x.y/(z)", "a b", "<", ""]);
    out.push(marks.link.create({ href, title: pick(rng, [null, "T"]) }));
  }
  if (rng() < 0.05) out.push(marks.html_tag.create({ tag: "sub", open: "<sub>", close: "</sub>" }));
  return schema.text("x", out).marks;
}

function inline(rng: Rng, cell: boolean): Node[] {
  const out: Node[] = [];
  for (let i = int(rng, 6); i > 0; i--) {
    const k = rng();
    if (k < 0.72) out.push(schema.text(text(rng), markSet(rng)));
    else if (k < 0.78 && !cell) out.push(nodes.soft_break.create());
    else if (k < 0.82 && !cell)
      out.push(nodes.hard_break.create({ markup: pick(rng, ["\\", "  ", "<br>"]) }));
    else if (k < 0.87) {
      const alt = pick(rng, ["", "alt", "a]b"]);
      const src = pick(rng, ["a.png", "a b.png"]);
      out.push(nodes.image.create({ src, alt, title: pick(rng, [null, "t"]) }));
    } else if (k < 0.92)
      out.push(nodes.math_inline.create({ tex: pick(rng, ["x", "a $ b", " y ", "1"]) }));
    else if (k < 0.96)
      out.push(nodes.html_inline.create({ html: pick(rng, ["<kbd>", "</kbd>", "<!-- c -->"]) }));
    else out.push(nodes.footnote_ref.create({ label: "1" }));
  }
  return out;
}

function textblock(rng: Rng): Node {
  const k = int(rng, 12);
  if (k < 7) return nodes.paragraph.create(null, inline(rng, false));
  if (k < 9) {
    const level = 1 + int(rng, 6);
    const style = level <= 2 && rng() < 0.4 ? "setext" : "atx";
    return nodes.heading.create({ level, style }, inline(rng, false));
  }
  const code = pick(rng, ["x = 1", "a\n\nb", "```", "~~~\n```", "  indented", "", "end\n"]);
  return nodes.code_block.create(
    { info: pick(rng, ["", "js", "a`b"]), fence: pick(rng, [null, "```", "~~~"]) },
    code ? schema.text(code) : undefined,
  );
}

function tableRows(rng: Rng): Node[] {
  const aligns = Array.from({ length: 1 + int(rng, 3) }, () =>
    pick(rng, [null, "left", "center", "right"]),
  );
  return Array.from({ length: 1 + int(rng, 3) }, (_, i) =>
    nodes.table_row.create(
      null,
      aligns.map((align) =>
        (i === 0 ? nodes.table_header : nodes.table_cell).create({ align }, inline(rng, true)),
      ),
    ),
  );
}

function atom(rng: Rng): Node {
  switch (int(rng, 4)) {
    case 0:
      return nodes.math_block.create({ tex: pick(rng, ["x", "a\nb", "", "$$"]) });
    case 1:
      return nodes.mermaid.create({ code: "graph TD;A-->B" });
    case 2:
      return nodes.html_block.create({ html: pick(rng, ["<div>\nx\n</div>", "<!-- c -->"]) });
    default:
      return nodes.table.create(null, tableRows(rng));
  }
}

function list(rng: Rng, depth: number): Node {
  const ordered = rng() < 0.4;
  const items = Array.from({ length: 1 + int(rng, 3) }, () => {
    const rest = rng() < 0.4 ? blocks(rng, depth + 1) : [];
    const checked = ordered ? null : pick(rng, [null, null, true, false]);
    return nodes.list_item.create({ checked }, [
      nodes.paragraph.create(null, inline(rng, false)),
      ...rest,
    ]);
  });
  const tight = rng() < 0.6;
  return ordered
    ? nodes.ordered_list.create(
        { start: pick(rng, [1, 1, 0, 5]), delim: pick(rng, [".", ")"]), tight },
        items,
      )
    : nodes.bullet_list.create({ marker: pick(rng, ["-", "*", "+"]), tight }, items);
}

function block(rng: Rng, depth: number): Node {
  const k = int(rng, depth > 2 ? 10 : 16);
  if (k < 8) return textblock(rng);
  if (k === 8) return nodes.horizontal_rule.create({ markup: pick(rng, ["---", "***", "___"]) });
  if (k === 9) return atom(rng);
  if (k < 12) {
    const alert = pick(rng, [null, null, "note"]);
    return nodes.blockquote.create({ alert }, blocks(rng, depth + 1));
  }
  return list(rng, depth);
}

function blocks(rng: Rng, depth: number): Node[] {
  return Array.from({ length: 1 + int(rng, 4) }, () => block(rng, depth));
}

/** A document with a footnote definition, so footnote references can be written. */
export function schemaDocument(rng: Rng): Node {
  const footnote = nodes.source_block.create({ kind: "footnote", source: "[^1]: The note." });
  const frontmatter = rng() < 0.1 ? "---\na: 1\n---" : null;
  const doc = nodes.doc.create({ frontmatter }, [...blocks(rng, 0), footnote]);
  doc.check();
  return doc;
}
