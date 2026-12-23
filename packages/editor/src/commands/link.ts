import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { EditorContext } from "../context.ts";
import { schema } from "../schema.ts";
import { isAllowedHref } from "../view/urls.ts";
import { insertImage } from "./insert.ts";
import { markRange } from "./marks.ts";

const link = schema.marks.link;

/** Mod+K / toolbar: link the selection, or insert the URL as a linked text. */
export async function promptInsertLink(view: EditorView, context: EditorContext) {
  const result = await context.ask(view, {
    title: "Insert link",
    fields: [{ name: "href", label: "URL", value: "https://", placeholder: "https://example.com" }],
    submitLabel: "Insert",
  });
  const href = result?.href?.trim();
  if (!href || href === "https://" || !isAllowedHref(href)) return;
  const { state } = view;
  const { from, to, empty } = state.selection;
  const mark = link.create({ href });
  if (!empty) {
    view.dispatch(state.tr.addMark(from, to, mark));
    return;
  }
  const tr = state.tr.insert(from, schema.text(href, [mark]));
  view.dispatch(
    tr.setSelection(TextSelection.create(tr.doc, from + href.length)).removeStoredMark(link),
  );
}

/**
 * The "Edit link" dialog for the link at `pos`. An empty URL removes the link; an unchanged
 * text keeps its inner formatting; a refused scheme leaves the link as it was.
 */
export async function editLinkAt(view: EditorView, context: EditorContext, pos: number) {
  const range = markRange(view.state.doc, pos, link);
  if (!range) return;
  const before = view.state.doc;
  const current = link.isInSet(before.resolve(range.from).nodeAfter?.marks ?? []);
  const text = before.textBetween(range.from, range.to, undefined, "\ufffc");
  const result = await context.ask(view, {
    title: "Edit link",
    fields: [
      {
        name: "href",
        label: "URL",
        value: current?.attrs.href ?? "https://",
        placeholder: "https://example.com",
      },
      { name: "text", label: "Text", value: text },
    ],
    submitLabel: "Save",
  });
  if (!result || view.state.doc !== before) return;
  const href = (result.href ?? "").trim();
  const tr = view.state.tr;
  if (!href) {
    view.dispatch(tr.removeMark(range.from, range.to, link));
    return;
  }
  if (!isAllowedHref(href)) return;
  const nextText = result.text ?? "";
  const textChanged = nextText !== "" && nextText !== text;
  if (!textChanged && href === current?.attrs.href) return;
  let to = range.to;
  if (textChanged) {
    const marks = before.resolve(range.from).nodeAfter?.marks ?? [];
    tr.replaceWith(range.from, range.to, schema.text(nextText, marks));
    to = range.from + nextText.length;
  }
  // An edited autolink or reference link is written back as an inline link.
  const attrs = { href, title: current?.attrs.title ?? null, kind: "inline", ref: null };
  tr.removeMark(range.from, to, link).addMark(range.from, to, link.create(attrs));
  view.dispatch(tr);
}

export async function promptInsertImage(view: EditorView, context: EditorContext) {
  const result = await context.ask(view, {
    title: "Insert image",
    fields: [{ name: "src", label: "Image URL", placeholder: "https://example.com/image.png" }],
    submitLabel: "Insert",
  });
  const src = result?.src?.trim();
  if (!src || !isAllowedHref(src)) return;
  insertImage(src, "image")(view.state, view.dispatch);
}
