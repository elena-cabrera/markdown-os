/** Markdown written to stress the engine: a grammar of every construct, and mutated real files. */
import { int, pick, type Rng } from "./random.ts";

const WORDS = [
  "alpha",
  "beta",
  "the",
  "fox",
  "snake_case",
  "x*y",
  "a_b_",
  "*em*",
  "_em_",
  "**strong**",
  "__strong__",
  "~~gone~~",
  "`code`",
  "``a`b``",
  "[link](http://a.b/c)",
  "[ref][r1]",
  "[r1]",
  '![img](i.png "t")',
  "<kbd>K</kbd>",
  "<br>",
  "&copy;",
  "&#35;",
  "\\*",
  "\\_",
  "$x^2$",
  "$5",
  "$$y$$",
  "https://e.com/p_q",
  "www.foo.org",
  "me@x.io",
  "[^n1]",
  "1.",
  "#",
  "|",
  "e.g.",
  "(paren)",
  '"quote"',
  "é",
  "日本",
  "**bold _nested_**",
  "*a **b** c*",
  "<span>s</span>",
  "<!-- c -->",
  "~",
  "a\\",
  "foo*",
  "*bar",
  "2*3*4",
  "a\tb",
];

function words(rng: Rng, count = 1 + int(rng, 7)): string {
  return Array.from({ length: count }, () => pick(rng, WORDS)).join(" ");
}

function prose(rng: Rng): string[] {
  const lines = [words(rng)];
  for (let i = int(rng, 3); i > 0; i--) {
    lines[lines.length - 1] += pick(rng, ["", "", "  ", "\\", "   "]);
    lines.push(words(rng));
  }
  return lines;
}

function table(rng: Rng): string[] {
  const cols = 1 + int(rng, 4);
  const wide = rng() < 0.5;
  const lead = rng() < 0.8;
  const trail = rng() < 0.8;
  const row = (cells: string[]) =>
    `${lead ? "| " : ""}${cells.map((cell) => (wide ? cell.padEnd(12) : cell)).join(" | ")}${trail ? " |" : ""}`;
  const delimiter = Array.from({ length: cols }, () => {
    const spec = pick(rng, ["---", ":--", "--:", ":-:"]);
    if (!wide) return spec;
    return `${spec[0]}${"-".repeat(10)}${spec[spec.length - 1]}`;
  });
  const rows = [row(Array.from({ length: cols }, (_, i) => `H${i}`)), row(delimiter)];
  for (let i = 1 + int(rng, 3); i > 0; i--) {
    const cells = ["a", "`x|y`", "a \\| b", "**b**", "", "long cell text", "$z$"];
    rows.push(row(Array.from({ length: cols }, () => pick(rng, cells))));
  }
  return rows;
}

function quote(rng: Rng, depth: number): string[] {
  const inner = block(rng, depth + 1);
  const style = pick(rng, ["> ", ">", "> > ", ">\t"]);
  const lazy = rng() < 0.2;
  const lines = inner.map((line, i) => {
    if (lazy && i > 0 && line.trim() && !/^[ \t]/.test(line)) return line;
    return line.trim() ? style + line : style.trimEnd();
  });
  if (rng() < 0.15) lines.unshift(`> [!${pick(rng, ["NOTE", "TIP", "WARNING"])}]`);
  return lines;
}

function list(rng: Rng, depth: number): string[] {
  const ordered = rng() < 0.4;
  const marker = ordered ? pick(rng, ["1.", "1)", "01."]) : pick(rng, ["-", "*", "+"]);
  const spacing = pick(rng, [" ", " ", " ", "  ", "\t"]);
  const loose = rng() < 0.3;
  const lines: string[] = [];
  let number = ordered ? Number.parseInt(marker, 10) : 0;
  for (let i = 1 + int(rng, 4); i > 0; i--) {
    const written = ordered ? `${pick(rng, [number, number, 1])}${marker.slice(-1)}` : marker;
    number++;
    const box = !ordered && rng() < 0.25 ? pick(rng, ["[ ] ", "[x] ", "[X] "]) : "";
    const first = prose(rng);
    lines.push(`${written}${spacing}${box}${first[0]}`);
    const width =
      spacing === "\t" ? 4 : Math.max(pick(rng, [2, 3, 4]), written.length + spacing.length);
    // Continuation lines are indented with spaces, a tab, or a mix, as real files do.
    const indent = pick(rng, [" ".repeat(width), " ".repeat(width), "\t", "  \t"]);
    for (const line of first.slice(1)) lines.push(rng() < 0.15 ? line : indent + line);
    if (rng() < 0.45) {
      const child = block(rng, depth + 1);
      if (rng() < 0.5 || !/^[-*+\d]/.test(child[0] ?? "")) lines.push("");
      for (const line of child) lines.push(line ? indent + line : "");
    }
    if (loose && i > 1) lines.push("");
  }
  return lines;
}

function block(rng: Rng, depth: number): string[] {
  switch (int(rng, depth < 3 ? 15 : 10)) {
    case 0:
      return [
        `${"#".repeat(1 + int(rng, 6))}${pick(rng, [" ", "  ", "\t"])}${words(rng, 3)}${pick(rng, ["", " #", " ##"])}`,
      ];
    case 1:
    case 2:
      return prose(rng);
    case 3: {
      const fence = pick(rng, ["```", "````", "~~~"]);
      return [
        fence + pick(rng, ["", "js", 'python title="x"']),
        ...prose(rng),
        "",
        "  indented",
        fence,
      ];
    }
    case 4:
      return ["    code line", "    \tmore", "", "\tafter blank"];
    case 5:
      return table(rng);
    case 6:
      return pick(rng, [
        ["$$", "x^2 + y", "$$"],
        ["$$x$$"],
        ["```mermaid", "graph TD; A-->B", "```"],
        ["<details>", "<summary>S</summary>", "", "body", "</details>"],
        ["<!-- comment -->"],
      ]);
    case 7:
      return [pick(rng, ["---", "***", "___", "- - -", " * * *"])];
    case 8:
      return [...prose(rng).slice(0, 2), pick(rng, ["===", "---", "=", "-----"])];
    case 9:
      return pick(rng, [
        ['[r1]: http://ref.example/x "Ref"'],
        ["[^n1]: The footnote", "    continued"],
        ["[R2]:", "  <a b>"],
      ]);
    case 10:
    case 11:
      return quote(rng, depth);
    default:
      return list(rng, depth);
  }
}

/** A document from the grammar, with random line endings, frontmatter and BOM. */
export function grammarDocument(rng: Rng): string {
  const eol = pick(rng, ["\n", "\n", "\n", "\r\n"]);
  const parts: string[] = [];
  if (rng() < 0.15) parts.push(["---", "title: T", "tags: [a, b]", "---"].join(eol));
  for (let i = 2 + int(rng, 8); i > 0; i--) parts.push(block(rng, 0).join(eol));
  let text = parts[0] ?? "";
  for (const part of parts.slice(1))
    text += pick(rng, [eol + eol, eol + eol, eol + eol + eol, eol]) + part;
  if (rng() < 0.1) text = `\uFEFF${text}`;
  return text + pick(rng, [eol, eol, eol, "", eol + eol]);
}

/** A window of a long file, cut at a blank line so it reads as a document. */
export function excerpt(rng: Rng, text: string): string {
  const lines = text.split(/(?<=\n)/);
  if (lines.length < 80) return text;
  let start = int(rng, lines.length - 40);
  while (start > 0 && (lines[start - 1] as string).trim() !== "") start--;
  return lines.slice(start, start + 40 + int(rng, 80)).join("");
}

/** `text` with `count` random line and character changes, as an external editor might make. */
export function mutate(rng: Rng, text: string, count: number): string {
  const lines = text.split(/(?<=\n)/);
  for (let k = 0; k < count && lines.length; k++) {
    const i = int(rng, lines.length);
    const line = lines[i] as string;
    switch (int(rng, 8)) {
      case 0:
        lines.splice(i, 1);
        break;
      case 1:
        lines.splice(i, 0, line);
        break;
      case 2: {
        const j = int(rng, lines.length);
        [lines[i], lines[j]] = [lines[j] as string, line];
        break;
      }
      case 3: {
        const at = int(rng, line.length);
        const typed = pick(rng, [
          "*",
          "_",
          "`",
          " ",
          "  ",
          "\t",
          "|",
          "[",
          "]",
          ">",
          "-",
          "1. ",
          "#",
        ]);
        lines[i] = line.slice(0, at) + typed + line.slice(at);
        break;
      }
      case 4:
        lines[i] = pick(rng, ["  ", " ", "    ", "\t"]) + line;
        break;
      case 5:
        lines[i] = line.replace(/^[ \t]{1,4}/, "");
        break;
      case 6:
        lines.splice(i, 0, "\n");
        break;
      default:
        lines[i] = line.replace(/\r?\n$/, "\r\n");
    }
  }
  return lines.join("");
}
