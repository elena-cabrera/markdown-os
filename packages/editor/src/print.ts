import { DOMSerializer, type Node } from "prosemirror-model";
import { readProperties } from "./frontmatter/properties.ts";
import { schema } from "./schema.ts";
import type { EditorHost } from "./types.ts";
import { h } from "./ui/dom.ts";
import { languageOf } from "./view/code-block-view.ts";
import { renderDiagram } from "./view/lazy/diagram.ts";
import { highlightHtml } from "./view/lazy/highlight.ts";
import { languageName } from "./view/lazy/languages.ts";
import { renderMath } from "./view/lazy/math.ts";
import { sanitizeHtml } from "./view/lazy/sanitize.ts";

type Pending = Promise<void>[];

function codeBlock(node: Node, pending: Pending): HTMLElement {
  const code = h("code", {}, node.textContent);
  const name = languageName(node.attrs.info);
  if (name)
    pending.push(
      highlightHtml(node.textContent, name).then(
        (html) => {
          code.innerHTML = html;
        },
        () => {},
      ),
    );
  return h(
    "div",
    { class: "md-code-block" },
    h(
      "div",
      { class: "md-code-header" },
      h("span", { class: "md-code-language" }, languageOf(node.attrs.info) || "text"),
    ),
    h("pre", {}, code),
  );
}

function math(node: Node, display: boolean, pending: Pending): HTMLElement {
  const el = h(
    display ? "div" : "span",
    { class: display ? "md-math" : "md-math-inline" },
    node.attrs.tex,
  );
  pending.push(
    renderMath(node.attrs.tex, display).then((result) => {
      if ("html" in result) el.innerHTML = result.html;
      else el.classList.add("md-math-error");
    }),
  );
  return el;
}

function rawHtml(node: Node, block: boolean, pending: Pending): HTMLElement {
  const el = h(block ? "div" : "span", { class: block ? "md-html" : "md-html-inline" });
  pending.push(
    sanitizeHtml(node.attrs.html).then((clean) => {
      el.innerHTML = clean;
    }),
  );
  return el;
}

function serializer(host: EditorHost, pending: Pending): DOMSerializer {
  const base = DOMSerializer.fromSchema(schema);
  return new DOMSerializer(
    {
      ...base.nodes,
      code_block: (node) => codeBlock(node, pending),
      mermaid: (node) => {
        const el = h("div", { class: "md-mermaid" });
        pending.push(
          renderDiagram(node.attrs.code, "light").then((result) => {
            if ("svg" in result) el.innerHTML = result.svg;
            else
              el.append(
                h(
                  "div",
                  { class: "md-mermaid-error" },
                  `Invalid mermaid syntax:\n${node.attrs.code}`,
                ),
              );
          }),
        );
        return el;
      },
      math_block: (node) => math(node, true, pending),
      math_inline: (node) => math(node, false, pending),
      html_block: (node) => rawHtml(node, true, pending),
      html_inline: (node) => rawHtml(node, false, pending),
      source_block: (node) => h("div", { class: "md-source" }, node.attrs.source),
      footnote_ref: (node) => h("sup", { class: "md-footnote-ref" }, node.attrs.label),
      image: (node) =>
        h("img", {
          src: host.imageUrl(node.attrs.src),
          alt: node.attrs.alt,
          title: node.attrs.title,
          width: node.attrs.width,
          height: node.attrs.height,
        }),
      list_item: (node) => {
        if (node.attrs.checked === null) return ["li", 0];
        const box = h("input", { type: "checkbox", disabled: true, checked: node.attrs.checked });
        const content = h("div", { class: "md-task-content" });
        return {
          dom: h(
            "li",
            { class: "md-task", "data-checked": String(node.attrs.checked) },
            box,
            content,
          ),
          contentDOM: content,
        };
      },
      table: () => {
        const body = h("tbody");
        return { dom: h("div", { class: "md-table" }, h("table", {}, body)), contentDOM: body };
      },
    },
    base.marks,
  );
}

function propertiesSection(frontmatter: string | null): HTMLElement | null {
  const properties = readProperties(frontmatter);
  if (!properties.length) return null;
  return h(
    "section",
    { class: "md-properties" },
    h(
      "div",
      { class: "md-properties-header" },
      h("span", { class: "md-properties-title" }, "Properties"),
    ),
    ...properties.map((p) =>
      h(
        "div",
        { class: "md-property" },
        h("span", { class: "md-property-key" }, p.key),
        h(
          "span",
          { class: "md-property-values" },
          ...(p.values.length
            ? p.values.map((v) => h("span", { class: "md-property-value" }, v))
            : ["—"]),
        ),
      ),
    ),
  );
}

/** A static, light-themed copy of the document with every diagram, formula and colour rendered. */
export async function renderForPrint(doc: Node, host: EditorHost): Promise<HTMLElement> {
  const pending: Pending = [];
  const content = serializer(host, pending).serializeFragment(doc.content);
  const article = h("article", { class: "md-doc" });
  article.append(content);
  const root = h("div", { class: "md-editor md-print", "data-theme": "light" });
  const properties = propertiesSection(doc.attrs.frontmatter);
  if (properties) root.append(properties);
  root.append(article);
  await Promise.all(pending);
  return root;
}
