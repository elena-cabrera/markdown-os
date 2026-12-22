import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { h } from "../ui/dom.ts";
import { icons } from "../ui/icons.ts";
import { insertParagraphAt } from "./node-actions.ts";

/** Blocks (code, diagrams, display math) that show "+" handles, with their positions. */
const hosts = new WeakMap<Element, () => number | undefined>();

export function registerGapHost(dom: HTMLElement, getPos: () => number | undefined) {
  hosts.set(dom, getPos);
}

type Side = "before" | "after";
interface Handle {
  pos: number;
  side: Side;
}

const key = new PluginKey<Handle | null>("gap-handles");
const edge = 40;

function handleWidget(view: EditorView, handle: Handle) {
  const label = handle.side === "before" ? "Add paragraph above" : "Add paragraph below";
  const plus = h("span", { class: "md-gap-plus" });
  plus.innerHTML = icons.plus;
  const button = h(
    "button",
    {
      type: "button",
      class: `md-gap-handle is-${handle.side}`,
      "aria-label": label,
      "data-tooltip": label,
      tabindex: -1,
    },
    plus,
  );
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", (event) => {
    event.preventDefault();
    view.dispatch(view.state.tr.setMeta(key, null));
    insertParagraphAt(view, handle.pos);
  });
  return button;
}

/**
 * "+" handles above and below code, diagram and math blocks. One pointer listener on the
 * editor; the hovered block is found from the event target and its box is measured only when
 * the pointer reaches a different block. The handle is a widget decoration: it is never part
 * of the document.
 */
export function gapHandlesPlugin(scroller: HTMLElement) {
  return new Plugin<Handle | null>({
    key,
    state: {
      init: () => null,
      apply(tr, handle) {
        const meta = tr.getMeta(key) as Handle | null | undefined;
        if (meta !== undefined) return meta;
        if (!handle || !tr.docChanged) return handle;
        const mapped = tr.mapping.mapResult(handle.pos);
        return mapped.deleted ? null : { ...handle, pos: mapped.pos };
      },
    },
    props: {
      decorations(state) {
        const handle = key.getState(state);
        if (!handle) return null;
        return DecorationSet.create(state.doc, [
          Decoration.widget(handle.pos, (view) => handleWidget(view, handle), {
            side: handle.side === "before" ? -1 : 1,
            key: `${handle.side}-${handle.pos}`,
            ignoreSelection: true,
          }),
        ]);
      },
    },
    view(view) {
      let host: Element | null = null;
      let box: DOMRect | null = null;
      let frame = 0;
      let lastEvent: PointerEvent | null = null;
      const set = (handle: Handle | null) => {
        const current = key.getState(view.state);
        if (current?.pos === handle?.pos && current?.side === handle?.side) return;
        box = null;
        view.dispatch(view.state.tr.setMeta(key, handle));
      };
      const update = () => {
        frame = 0;
        const event = lastEvent;
        if (!event) return;
        const target = event.target as Element;
        if (target.closest?.(".md-gap-handle")) return;
        const next = target.closest?.(".md-gap-host") ?? null;
        const getPos = next && hosts.get(next);
        if (!next || !getPos) {
          host = null;
          set(null);
          return;
        }
        if (next !== host || !box) {
          host = next;
          box = next.getBoundingClientRect();
        }
        const pos = getPos();
        const node = pos === undefined ? null : view.state.doc.nodeAt(pos);
        if (pos === undefined || !node) return;
        if (event.clientY < box.top + edge) set({ pos, side: "before" });
        else if (event.clientY > box.bottom - edge)
          set({ pos: pos + node.nodeSize, side: "after" });
        else set(null);
      };
      const onMove = (event: PointerEvent) => {
        lastEvent = event;
        frame ||= requestAnimationFrame(update);
      };
      const onLeave = () => {
        host = null;
        set(null);
      };
      const forgetBox = () => {
        box = null;
      };
      view.dom.addEventListener("pointermove", onMove);
      view.dom.addEventListener("pointerleave", onLeave);
      scroller.addEventListener("scroll", forgetBox, { passive: true });
      return {
        destroy() {
          cancelAnimationFrame(frame);
          view.dom.removeEventListener("pointermove", onMove);
          view.dom.removeEventListener("pointerleave", onLeave);
          scroller.removeEventListener("scroll", forgetBox);
        },
      };
    },
  });
}
