import type { HeadingInfo } from "@markdown-os/editor";
import { useApp } from "./app-context.ts";

interface OutlineNode {
  heading: HeadingInfo;
  index: number;
  children: OutlineNode[];
}

/** Nests headings by level; a jump of several levels nests one step. */
export function outline(headings: readonly HeadingInfo[]): OutlineNode[] {
  const root: OutlineNode[] = [];
  const stack: { level: number; children: OutlineNode[] }[] = [{ level: 0, children: root }];
  headings.forEach((heading, index) => {
    while (stack.length > 1 && (stack.at(-1)?.level ?? 0) >= heading.level) stack.pop();
    const node: OutlineNode = { heading, index, children: [] };
    stack.at(-1)?.children.push(node);
    stack.push({ level: heading.level, children: node.children });
  });
  return root;
}

/** The document outline: in the sidebar ("Contents") and, in focus mode, at the left. */
export function Toc({ variant = "sidebar" }: { variant?: "sidebar" | "focus" }) {
  const { editor, editorSignals, layout } = useApp();
  const headings = editorSignals.headings.value;
  const current = editorSignals.currentHeading.value;
  if (headings.length === 0) {
    return variant === "sidebar" ? <p class="sidebar-note">No headings</p> : null;
  }
  const renderNodes = (nodes: OutlineNode[]) => (
    <ul>
      {nodes.map((node) => (
        <li key={`${node.index}-${node.heading.slug}`}>
          <a
            href={`#${node.heading.slug}`}
            aria-current={node.index === current ? "location" : undefined}
            onClick={(event) => {
              event.preventDefault();
              editor.scrollToHeading(node.heading);
              layout.drawerOpen.value = false;
            }}
          >
            {node.heading.text}
          </a>
          {node.children.length > 0 && renderNodes(node.children)}
        </li>
      ))}
    </ul>
  );
  return (
    <nav class={variant === "sidebar" ? "toc" : "focus-toc"} aria-label="Contents">
      {renderNodes(outline(headings))}
    </nav>
  );
}
