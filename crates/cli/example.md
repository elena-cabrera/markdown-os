---
title: Markdown-OS Showcase
tags: [markdown, editor]
---

# Markdown-OS Showcase

This file is a tour of what the editor renders. Everything you see is editable in place, and
changes are saved to disk about a second after you stop typing. Open it with
`markdown-os open example.md` and change anything you like.

The **Properties** panel above shows the YAML front matter at the top of this file. Click a row
to edit it, or **+** to add one.

## Text

Text can be **bold**, *italic*, ~~struck through~~ or `inline code`, and can link to
[the project on GitHub](https://github.com/elena-cabrera/markdown-os).

Type the markers and the formatting appears as you write: `**bold**`, `*italic*`, `~~strike~~`
and `` `code` ``. Lines that start with `# `, `> `, `- `, `1. ` or `- [ ] ` become headings,
quotes, lists and checklists.

| Shortcut | Action |
| --- | --- |
| Mod+B / Mod+I | Bold / italic |
| Mod+Shift+X | Strikethrough |
| Mod+K | Insert a link |
| Mod+E | Inline code, or a code block when nothing is selected |
| Mod+F | Find |
| Mod+Z / Mod+Shift+Z | Undo / redo |

Mod is Cmd on macOS and Ctrl elsewhere.

## Lists

- Bullet lists
  - can be nested
- [x] Checklists, with boxes you can click
- [ ] and items still to do

1. Numbered lists
2. keep their numbers

> Quotes stand out from the text around them.

---

## Code

Code blocks are highlighted by language. Click one to edit its source.

```python
def greet(name: str) -> str:
    return f"Hello, {name}!"
```

```javascript
const total = [1, 2, 3].reduce((sum, n) => sum + n, 0);
console.log(`Total: ${total}`);
```

## Diagrams

Mermaid code blocks render as diagrams. Use the fullscreen button to pan and zoom.

```mermaid
graph TD
  A[Write markdown] --> B{Looks right?}
  B -->|Yes| C[Saved automatically]
  B -->|No| A
```

## Math

Inline math such as $e^{i\pi} + 1 = 0$ sits in the text. Display math gets its own block:

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$

## Tables

| Feature | Left | Center | Right |
| :--- | :--- | :---: | ---: |
| Alignment | text | text | 42 |
| Editing | click a cell | type | Tab moves on |

Click inside a table to add or remove rows and columns.

## Images

Paste or drop an image into the editor. It is saved in the `images` folder of the workspace and
linked relative to the document, so the link also works on GitHub and in other editors.
