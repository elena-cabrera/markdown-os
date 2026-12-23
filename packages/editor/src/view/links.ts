import { Plugin } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { editLinkAt } from "../commands/link.ts";
import type { EditorContext } from "../context.ts";
import { schema } from "../schema.ts";
import { isMac, isModClick } from "../ui/shortcuts.ts";
import { isExternalHref } from "./urls.ts";

/**
 * Types `text` when the caret is right after a link, which does not grow. Left to it, WebKit
 * steps out of the link by making it and the formatting around it again.
 */
function typeAfterLink(view: EditorView, text: string): boolean {
  const { $from, from, to, empty } = view.state.selection;
  const link = empty && $from.nodeBefore && schema.marks.link.isInSet($from.nodeBefore.marks);
  if (!link || link.isInSet($from.marks())) return false;
  const typed = () => view.state.tr.insertText(text).scrollIntoView();
  if (!view.someProp("handleTextInput", (handle) => handle(view, from, to, text, typed)))
    view.dispatch(typed());
  return true;
}

/**
 * Links: a plain click edits the link, Mod+click opens it (external links through the host,
 * `#anchors` by scrolling to the heading). The pointer cursor shows only while Mod is held.
 */
export function linksPlugin(context: EditorContext, scrollToAnchor: (slug: string) => void) {
  let pressed: { x: number; y: number } | null = null;
  return new Plugin({
    props: {
      handleDOMEvents: {
        mousedown(_view, event) {
          pressed = { x: event.clientX, y: event.clientY };
          return false;
        },
        beforeinput(view, event) {
          if (event.inputType !== "insertText" || !event.data || view.composing) return false;
          if (!typeAfterLink(view, event.data)) return false;
          event.preventDefault();
          return true;
        },
      },
      handleClick(view: EditorView, pos: number, event: MouseEvent) {
        const anchor = (event.target as HTMLElement).closest?.("a[href]");
        if (!anchor || !view.dom.contains(anchor)) return false;
        const start = pressed;
        pressed = null;
        if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 3) return false;
        const mark = schema.marks.link.isInSet(view.state.doc.resolve(pos).marks());
        const href: string = mark?.attrs.href ?? anchor.getAttribute("href") ?? "";
        if (isModClick(event)) {
          event.preventDefault();
          if (href.startsWith("#")) scrollToAnchor(decodeURIComponent(href.slice(1)));
          else if (isExternalHref(href)) context.host.openLink(href);
          return true;
        }
        if (!view.state.selection.empty) return false;
        void editLinkAt(view, context, pos);
        return true;
      },
    },
    view(view) {
      const toggle = (event: KeyboardEvent) => {
        view.dom.classList.toggle("md-mod-held", isMac ? event.metaKey : event.ctrlKey);
      };
      const clear = () => view.dom.classList.remove("md-mod-held");
      window.addEventListener("keydown", toggle);
      window.addEventListener("keyup", toggle);
      window.addEventListener("blur", clear);
      return {
        destroy() {
          window.removeEventListener("keydown", toggle);
          window.removeEventListener("keyup", toggle);
          window.removeEventListener("blur", clear);
        },
      };
    },
  });
}
