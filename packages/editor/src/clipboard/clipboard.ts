import { Fragment, type Mark, type Node, Slice } from "prosemirror-model";
import { Plugin, type Selection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { EditorContext } from "../context.ts";
import { parseMarkdown } from "../markdown/index.ts";
import { schema } from "../schema.ts";
import { loadSerializer, serializerIfLoaded } from "../serializer.ts";
import { isAllowedHref } from "../view/urls.ts";
import { isRichHtml, looksLikeMarkdown } from "./detect.ts";

/** Pasted nodes are new: drop source ids and anything with a refused URL. */
function cleanFragment(fragment: Fragment): Fragment {
  const nodes: Node[] = [];
  fragment.forEach((node) => {
    if (
      node.type === schema.nodes.image &&
      !isAllowedHref(node.attrs.src) &&
      !node.attrs.src.startsWith("data:image/")
    )
      return;
    const marks = node.marks.filter(
      (mark: Mark) => mark.type !== schema.marks.link || isAllowedHref(mark.attrs.href),
    );
    const attrs = "sid" in node.attrs ? { ...node.attrs, sid: null } : node.attrs;
    nodes.push(
      node.isText ? node.mark(marks) : node.type.create(attrs, cleanFragment(node.content), marks),
    );
  });
  return Fragment.from(nodes);
}

/** A slice as a standalone document, for writing it out as markdown. */
function sliceAsDoc(slice: Slice): Node | null {
  let content = slice.content;
  const first = content.firstChild;
  if (!first) return null;
  if (first.isInline) content = Fragment.from(schema.nodes.paragraph.create(null, content));
  else if (first.type === schema.nodes.list_item)
    content = Fragment.from(schema.nodes.bullet_list.create(null, content));
  else if (first.type === schema.nodes.table_row)
    content = Fragment.from(schema.nodes.table.create(null, content));
  return schema.topNodeType.createAndFill(null, cleanFragment(content));
}

/**
 * Pasted markdown as content. Text that reads as one paragraph keeps the spaces around it,
 * which reading drops, so it can go in the middle of a sentence: not at the start or the end of
 * a block, where the file cannot hold them.
 */
function pastedMarkdown(text: string, { $from, $to }: Selection): Fragment {
  const content = cleanFragment(parseMarkdown(text, { records: false }).doc.content);
  const paragraph = content.childCount === 1 ? content.firstChild : null;
  if (paragraph?.type !== schema.nodes.paragraph) return content;
  const lead = $from.parentOffset > 0 && /^[ \t]+/.exec(text)?.[0];
  const trail = $to.parentOffset < $to.parent.content.size && /[ \t]+$/.exec(text)?.[0];
  let inline = paragraph.content;
  if (lead) inline = Fragment.from(schema.text(lead)).append(inline);
  if (trail) inline = inline.append(Fragment.from(schema.text(trail)));
  return Fragment.from(paragraph.copy(inline));
}

/** The content of a paste over `selection` whose plain text clearly is markdown, else null. */
export function markdownIn(event: ClipboardEvent, selection: Selection): Fragment | null {
  const text = event.clipboardData?.getData("text/plain") ?? "";
  const html = event.clipboardData?.getData("text/html") ?? "";
  if (!text || (html && isRichHtml(html)) || !looksLikeMarkdown(text)) return null;
  return pastedMarkdown(text, selection);
}

function imageFiles(data: DataTransfer | null): File[] {
  return Array.from(data?.files ?? []).filter((file) => file.type.startsWith("image/"));
}

/**
 * Store each image through the host and insert it at `pos`, one after the other. If the user
 * edited meanwhile, the rest go to the caret.
 */
async function insertImages(view: EditorView, context: EditorContext, files: File[], pos: number) {
  let at = pos;
  let expected = view.state.doc;
  for (const file of files) {
    let src: string;
    try {
      src = await context.host.saveImage(file);
    } catch {
      continue;
    }
    if (view.isDestroyed) return;
    if (view.state.doc !== expected) at = view.state.selection.from;
    const image = schema.nodes.image.create({
      src,
      alt: file.name.replace(/\.[^.]+$/, "") || "image",
    });
    const tr = view.state.tr.insert(at, image);
    at = tr.mapping.map(at);
    view.dispatch(tr.scrollIntoView());
    expected = view.state.doc;
  }
}

/**
 * Paste and copy. Copied text is markdown. Pasted images go through `host.saveImage`; pasted
 * plain text that clearly is markdown becomes formatted content; HTML goes through the schema.
 */
export function clipboardPlugin(context: EditorContext) {
  return new Plugin({
    props: {
      clipboardTextSerializer(slice) {
        const doc = sliceAsDoc(slice);
        const serializer = serializerIfLoaded();
        if (doc && serializer) return serializer.toMarkdown(doc);
        void loadSerializer();
        return slice.content.textBetween(0, slice.content.size, "\n\n");
      },
      transformPasted(slice) {
        return new Slice(cleanFragment(slice.content), slice.openStart, slice.openEnd);
      },
      handlePaste(view, event) {
        const images = imageFiles(event.clipboardData);
        if (images.length) {
          void insertImages(view, context, images, view.state.selection.from);
          return true;
        }
        if (view.state.selection.$from.parent.type.spec.code) return false;
        const content = markdownIn(event, view.state.selection);
        if (!content) return false;
        view.dispatch(view.state.tr.replaceSelection(Slice.maxOpen(content)).scrollIntoView());
        return true;
      },
      handleDrop(view, event) {
        const images = imageFiles(event.dataTransfer);
        if (!images.length) return false;
        event.preventDefault();
        const pos =
          view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ??
          view.state.selection.from;
        void insertImages(view, context, images, pos);
        return true;
      },
    },
  });
}
