import type { EditorView } from "prosemirror-view";
import type { EditorContext } from "../context.ts";
import { h, iconButton } from "../ui/dom.ts";
import { type Property, readProperties, removeProperty, setProperty } from "./properties.ts";

/**
 * The "Properties" panel above the document. Edits go through `tr.setDocAttribute`, so they
 * are undoable and the document stays the single source of truth.
 */
export class PropertiesPanel {
  readonly dom: HTMLElement;
  private shown: string | null | undefined;

  constructor(
    private readonly view: () => EditorView,
    private readonly context: EditorContext,
  ) {
    this.dom = h("div", { class: "md-properties-host" });
  }

  /** Re-render when the frontmatter changed. Cheap otherwise. */
  update(frontmatter: string | null) {
    if (frontmatter === this.shown) return;
    this.shown = frontmatter;
    const properties = readProperties(frontmatter);
    const add = iconButton({
      icon: "plus",
      label: "Add property",
      onClick: () => void this.edit(null),
    });
    if (frontmatter === null) {
      this.dom.replaceChildren(
        h(
          "section",
          { class: "md-properties is-empty" },
          h("span", { class: "md-properties-hint" }, "No properties"),
          add,
        ),
      );
      return;
    }
    this.dom.replaceChildren(
      h(
        "section",
        { class: "md-properties", "aria-label": "Properties" },
        h(
          "div",
          { class: "md-properties-header" },
          h("span", { class: "md-properties-title" }, "Properties"),
          add,
        ),
        ...properties.map((property) => this.row(property)),
      ),
    );
  }

  private row(property: Property) {
    const values = property.values.length
      ? property.values.map((value) => h("span", { class: "md-property-value" }, value))
      : [h("span", { class: "md-property-empty" }, "—")];
    const row = h(
      "div",
      { class: "md-property" },
      h("span", { class: "md-property-key" }, property.key),
      h("span", { class: "md-property-values" }, ...values),
      h(
        "span",
        { class: "md-property-actions" },
        iconButton({
          icon: "edit",
          label: "Edit property",
          onClick: () => void this.edit(property),
        }),
        iconButton({
          icon: "trash",
          label: "Remove property",
          className: "md-danger",
          onClick: () => this.apply(removeProperty(this.current() ?? "", property.key)),
        }),
      ),
    );
    row.addEventListener("click", () => void this.edit(property));
    return row;
  }

  private current(): string | null {
    return this.view().state.doc.attrs.frontmatter;
  }

  private async edit(property: Property | null) {
    const result = await this.context.ask(this.view(), {
      title: property ? "Edit property" : "Add property",
      fields: [
        { name: "key", label: "Key", value: property?.key ?? "", placeholder: "e.g. tags" },
        {
          name: "value",
          label: "Value",
          value: property?.values.join(", ") ?? "",
          placeholder: "single value or comma-separated values",
        },
      ],
      submitLabel: property ? "Save" : "Add",
    });
    if (!result) return;
    if (property && result.key === property.key && result.value === property.values.join(", "))
      return;
    const next = setProperty(
      this.current(),
      property?.key ?? null,
      result.key ?? "",
      result.value ?? "",
    );
    if (next !== null) this.apply(next);
  }

  private apply(frontmatter: string | null) {
    if (frontmatter === this.current()) return;
    const view = this.view();
    view.dispatch(view.state.tr.setDocAttribute("frontmatter", frontmatter));
  }
}
