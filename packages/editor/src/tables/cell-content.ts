import { Fragment, type Node } from "prosemirror-model";
import { schema } from "../schema.ts";

const { code_block, math_block, math_inline, table_row, hard_break, soft_break } = schema.nodes;

/** A line break as a cell writes it. */
const cellBreak = () => hard_break.create({ markup: "<br>" });

/** Inline content with its line breaks as a cell holds them: a newline is a space. */
function inCell(content: Fragment): Fragment {
  const nodes: Node[] = [];
  content.forEach((node) => {
    if (node.type === soft_break) nodes.push(schema.text(" "));
    else if (node.type === hard_break) nodes.push(cellBreak());
    else nodes.push(node);
  });
  return Fragment.from(nodes);
}

/** The lines `node` holds as inline content, each a fragment. Blocks with no text give none. */
function lines(node: Node): Fragment[] {
  if (node.type === code_block)
    return node.textContent
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => Fragment.from(schema.text(line, [schema.marks.code.create()])));
  if (node.type === math_block) return [Fragment.from(math_inline.create({ tex: node.attrs.tex }))];
  if (node.type === table_row) {
    let row = Fragment.empty;
    node.forEach((cell) => {
      if (row.size && cell.content.size) row = row.append(Fragment.from(schema.text(" ")));
      row = row.append(inCell(cell.content));
    });
    return [row];
  }
  if (node.isTextblock) return [inCell(node.content)];
  return blockLines(node.content);
}

function blockLines(content: Fragment): Fragment[] {
  const found: Fragment[] = [];
  content.forEach((child) => {
    found.push(...lines(child));
  });
  return found;
}

/**
 * Pasted content as what a table cell can hold: the inline content of each block, one line
 * per block or table row, the cells of a row parted by spaces. Inline content stays as it is.
 */
export function cellContent(content: Fragment): Fragment {
  if (content.firstChild?.isInline) return inCell(content);
  let inline = Fragment.empty;
  for (const line of blockLines(content)) {
    if (!line.size) continue;
    if (inline.size) inline = inline.addToEnd(cellBreak());
    inline = inline.append(line);
  }
  return inline;
}
