import type { MarkdownIt, StateCore } from "markdown-it";

/** `[ ]` or `[x]` opening a paragraph, then whitespace or nothing. */
const BOX = /^\[([ xX])\](?:[ \t]*\n|[ \t]+|$)/;

/**
 * GFM's task box: `[ ]` or `[x]` opening the first paragraph of a list item, on the item's
 * line. It is taken off the paragraph before inline content is read, as GFM does, so that a
 * definition of the label `x` does not make it a link. The item token gets `meta.checked`.
 */
export function taskBoxes(md: MarkdownIt): void {
  md.core.ruler.after("block", "task_box", (state: StateCore) => {
    const { tokens } = state;
    for (let i = 0; i + 2 < tokens.length; i++) {
      const [item, open, inline] = [tokens[i], tokens[i + 1], tokens[i + 2]];
      if (item?.type !== "list_item_open" || open?.type !== "paragraph_open" || !inline) continue;
      if (open.map?.[0] !== item.map?.[0]) continue;
      const found = BOX.exec(inline.content);
      if (!found) continue;
      inline.content = inline.content.slice(found[0].length);
      item.meta = { ...item.meta, checked: found[1] !== " " };
    }
  });
}
