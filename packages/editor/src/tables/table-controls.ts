import { type EditorState, Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import { h, iconButton } from "../ui/dom.ts";
import {
  addColumnRight,
  addRowBelow,
  type CellRef,
  cellAt,
  columnAlign,
  deleteColumnAt,
  deleteRowAt,
  deleteTableAt,
  setColumnAlign,
} from "./table-commands.ts";

type Preview = {
  kind: "delete-row" | "delete-col" | "delete-table" | "insert-row" | "insert-col";
  ref: CellRef;
};

const key = new PluginKey<Preview | null>("table-controls");
const hideDelay = 400;
const handleOffset = 34;

/** Classes for the cells a hovered control would affect, and the active table's border. */
function decorations(state: EditorState): DecorationSet | null {
  const decos: Decoration[] = [];
  const active = cellAt(state.doc, state.selection.head);
  if (active)
    decos.push(
      Decoration.node(active.tablePos, active.tablePos + active.table.nodeSize, {
        class: "is-active",
      }),
    );
  const preview = key.getState(state);
  if (preview) {
    const { ref, kind } = preview;
    if (kind === "delete-table") {
      decos.push(
        Decoration.node(ref.tablePos, ref.tablePos + ref.table.nodeSize, {
          class: "is-delete-preview",
        }),
      );
    } else {
      const byRow = kind === "delete-row" || kind === "insert-row";
      const cells = byRow
        ? ref.map.cellsInRect({ left: 0, right: ref.map.width, top: ref.row, bottom: ref.row + 1 })
        : ref.map.cellsInRect({
            left: ref.col,
            right: ref.col + 1,
            top: 0,
            bottom: ref.map.height,
          });
      const className = kind.startsWith("delete")
        ? "md-cell-delete-preview"
        : byRow
          ? "md-cell-insert-below"
          : "md-cell-insert-right";
      for (const offset of cells) {
        const pos = ref.tablePos + 1 + offset;
        const cell = state.doc.nodeAt(pos);
        if (cell) decos.push(Decoration.node(pos, pos + cell.nodeSize, { class: className }));
      }
    }
  }
  return decos.length ? DecorationSet.create(state.doc, decos) : null;
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

/**
 * Table controls, drawn once per editor outside the document: a toolbar under the table the
 * caret is in (row and column steppers, alignment, delete) and handles next to the hovered or
 * current cell. Every action resolves its cell afresh, so controls never act on a stale table.
 */
export function tableControlsPlugin(layer: HTMLElement) {
  return new Plugin<Preview | null>({
    key,
    state: {
      init: () => null,
      apply: (tr, preview) => {
        const meta = tr.getMeta(key) as Preview | null | undefined;
        if (meta !== undefined) return meta;
        return tr.docChanged ? null : preview;
      },
    },
    props: { decorations },
    view: (view) => new TableControls(view, layer),
  });
}

class TableControls {
  private readonly toolbar: HTMLElement;
  private readonly rows: HTMLElement;
  private readonly cols: HTMLElement;
  private readonly removeRow: HTMLButtonElement;
  private readonly removeCol: HTMLButtonElement;
  private readonly align: Record<"left" | "center" | "right", HTMLButtonElement>;
  private readonly handles: HTMLElement;
  private readonly deleteRowHandle: HTMLButtonElement;
  private readonly deleteColHandle: HTMLButtonElement;
  private hoverCell: HTMLElement | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | undefined;
  private frame = 0;

  constructor(
    private readonly view: EditorView,
    private readonly layer: HTMLElement,
  ) {
    const act =
      (
        run: (ref: CellRef) => (s: EditorState, d?: EditorView["dispatch"]) => boolean,
        which: "active" | "handle",
      ) =>
      () => {
        const ref = which === "active" ? this.activeRef() : this.handleRef();
        if (!ref) return;
        this.preview(null);
        run(ref)(this.view.state, this.view.dispatch);
        this.view.focus();
      };
    const previewOn = (button: HTMLElement, kind: Preview["kind"], which: "active" | "handle") => {
      button.addEventListener("pointerenter", () => {
        const ref = which === "active" ? this.activeRef() : this.handleRef();
        if (ref && !(button as HTMLButtonElement).disabled) this.preview({ kind, ref });
      });
      button.addEventListener("pointerleave", () => this.preview(null));
      return button;
    };

    this.removeRow = previewOn(
      iconButton({ icon: "minus", label: "Remove row", onClick: act(deleteRowAt, "active") }),
      "delete-row",
      "active",
    ) as HTMLButtonElement;
    this.removeCol = previewOn(
      iconButton({ icon: "minus", label: "Remove column", onClick: act(deleteColumnAt, "active") }),
      "delete-col",
      "active",
    ) as HTMLButtonElement;
    this.rows = h("span", { class: "md-stepper-count" });
    this.cols = h("span", { class: "md-stepper-count" });
    const alignButton = (
      value: "left" | "center" | "right",
      label: string,
      icon: "alignLeft" | "alignCenter" | "alignRight",
    ) =>
      iconButton({
        icon,
        label,
        onClick: act(
          (ref) => setColumnAlign(ref, columnAlign(ref) === value ? null : value),
          "active",
        ),
      });
    this.align = {
      left: alignButton("left", "Align column left", "alignLeft"),
      center: alignButton("center", "Align column center", "alignCenter"),
      right: alignButton("right", "Align column right", "alignRight"),
    };
    this.toolbar = h(
      "div",
      { class: "md-table-toolbar", role: "toolbar", "aria-label": "Table" },
      h(
        "span",
        { class: "md-stepper" },
        this.removeRow,
        this.rows,
        previewOn(
          iconButton({ icon: "plus", label: "Add row below", onClick: act(addRowBelow, "active") }),
          "insert-row",
          "active",
        ),
      ),
      h(
        "span",
        { class: "md-stepper" },
        this.removeCol,
        this.cols,
        previewOn(
          iconButton({
            icon: "plus",
            label: "Add column right",
            onClick: act(addColumnRight, "active"),
          }),
          "insert-col",
          "active",
        ),
      ),
      h("span", { class: "md-table-align" }, this.align.left, this.align.center, this.align.right),
      h("span", { class: "md-toolbar-divider" }),
      previewOn(
        iconButton({
          icon: "trash",
          label: "Delete table",
          className: "md-danger",
          onClick: act(deleteTableAt, "active"),
        }),
        "delete-table",
        "active",
      ),
    );

    this.deleteRowHandle = previewOn(
      iconButton({
        icon: "trash",
        label: "Delete row",
        className: "md-table-handle md-danger is-row",
        onClick: act(deleteRowAt, "handle"),
      }),
      "delete-row",
      "handle",
    ) as HTMLButtonElement;
    this.deleteColHandle = previewOn(
      iconButton({
        icon: "trash",
        label: "Delete column",
        className: "md-table-handle md-danger is-col",
        onClick: act(deleteColumnAt, "handle"),
      }),
      "delete-col",
      "handle",
    ) as HTMLButtonElement;
    this.handles = h(
      "div",
      { class: "md-table-handles" },
      this.deleteRowHandle,
      previewOn(
        iconButton({
          icon: "plus",
          label: "Insert row below",
          className: "md-table-handle is-row-insert",
          onClick: act(addRowBelow, "handle"),
        }),
        "insert-row",
        "handle",
      ),
      previewOn(
        iconButton({
          icon: "plus",
          label: "Insert column right",
          className: "md-table-handle is-col-insert",
          onClick: act(addColumnRight, "handle"),
        }),
        "insert-col",
        "handle",
      ),
      this.deleteColHandle,
    );
    this.toolbar.hidden = true;
    this.handles.hidden = true;
    layer.append(this.toolbar, this.handles);

    this.handles.addEventListener("pointerenter", () => clearTimeout(this.hideTimer));
    this.handles.addEventListener("pointerleave", () => this.scheduleHide());
    view.dom.addEventListener("pointermove", this.onPointerMove);
    view.dom.addEventListener("pointerleave", this.onPointerLeave);
    window.addEventListener("resize", this.schedule);
    this.schedule();
  }

  private readonly onPointerMove = (event: PointerEvent) => {
    const cell = (event.target as HTMLElement).closest?.<HTMLElement>("td, th") ?? null;
    if (!cell || !this.view.dom.contains(cell)) return;
    clearTimeout(this.hideTimer);
    if (cell === this.hoverCell) return;
    this.hoverCell = cell;
    this.schedule();
  };

  private readonly onPointerLeave = () => this.scheduleHide();

  private scheduleHide() {
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      this.hoverCell = null;
      this.schedule();
    }, hideDelay);
  }

  private readonly schedule = () => {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.render();
    });
  };

  private preview(preview: Preview | null) {
    this.view.dispatch(this.view.state.tr.setMeta(key, preview));
  }

  private activeRef(): CellRef | null {
    return cellAt(this.view.state.doc, this.view.state.selection.head);
  }

  /** The hovered cell, or the caret's cell when nothing is hovered. */
  private handleRef(): CellRef | null {
    if (this.hoverCell?.isConnected) {
      try {
        return (
          cellAt(this.view.state.doc, this.view.posAtDOM(this.hoverCell, 0)) ?? this.activeRef()
        );
      } catch {
        this.hoverCell = null;
      }
    }
    return this.activeRef();
  }

  update(view: EditorView, prev: EditorState) {
    if (view.state.doc !== prev.doc || !view.state.selection.eq(prev.selection)) this.schedule();
  }

  /** Read layout once per frame at most, and only when a table is involved. */
  private render() {
    const active = this.activeRef();
    const handle = this.handleRef();
    const origin = active || handle ? this.layer.getBoundingClientRect() : null;
    this.toolbar.hidden = !active;
    if (active && origin) {
      const { map } = active;
      this.rows.textContent = plural(map.height, "row");
      this.cols.textContent = plural(map.width, "column");
      this.removeRow.disabled = map.height <= 1;
      this.removeCol.disabled = map.width <= 1;
      const align = columnAlign(active);
      for (const [value, button] of Object.entries(this.align))
        button.setAttribute("aria-pressed", String(align === value));
      const table = this.tableBox(active);
      if (table) {
        this.toolbar.style.left = `${table.left - origin.left + table.width / 2}px`;
        this.toolbar.style.top = `${table.bottom - origin.top + 8}px`;
      }
    }
    this.handles.hidden = !handle;
    if (handle && origin) {
      const table = this.tableBox(handle);
      const cellDom = this.view.nodeDOM(
        handle.tablePos + 1 + (handle.map.map[handle.row * handle.map.width + handle.col] ?? 0),
      );
      if (!table || !(cellDom instanceof HTMLElement)) {
        this.handles.hidden = true;
        return;
      }
      const cell = cellDom.getBoundingClientRect();
      const left = table.left - origin.left - handleOffset;
      // On the top border: the cells' top padding has room, the block above may not.
      const top = table.top - origin.top;
      this.place(".is-row", left, cell.top - origin.top + cell.height / 2);
      this.place(".is-row-insert", left, cell.bottom - origin.top);
      this.place(".is-col", cell.left - origin.left + cell.width / 2, top);
      this.place(".is-col-insert", cell.right - origin.left, top);
      this.deleteRowHandle.disabled = handle.map.height <= 1;
      this.deleteColHandle.disabled = handle.map.width <= 1;
    }
  }

  private tableBox(ref: CellRef): DOMRect | null {
    const dom = this.view.nodeDOM(ref.tablePos);
    const table = dom instanceof HTMLElement ? (dom.querySelector("table") ?? dom) : null;
    return table?.getBoundingClientRect() ?? null;
  }

  /** Centre a handle on (x, y) of the layer. */
  private place(selector: string, x: number, y: number) {
    const button = this.handles.querySelector<HTMLElement>(selector);
    if (button) button.style.transform = `translate(${x - 12}px, ${y - 12}px)`;
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    clearTimeout(this.hideTimer);
    this.view.dom.removeEventListener("pointermove", this.onPointerMove);
    this.view.dom.removeEventListener("pointerleave", this.onPointerLeave);
    window.removeEventListener("resize", this.schedule);
    this.toolbar.remove();
    this.handles.remove();
  }
}
