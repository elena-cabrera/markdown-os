#!/usr/bin/env node
import { createHash } from "node:crypto";
// Deterministic markdown fixture generator for Markdown-OS benchmarks.
// Usage: node gen-fixtures.mjs [outDir]   (default: ./fixtures)
// Produces doc-10k.md, doc-100k.md, doc-1m.md (+ manifest.json with sizes and sha256).
// Same seed + same code => byte-identical output, so v1 and v2 are measured on the same input.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(process.argv[2] || join(here, "fixtures"));
mkdirSync(outDir, { recursive: true });

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = (
  "the editor keeps markdown source stable while users write notes about systems design latency " +
  "throughput caching storage index query render layout schedule release review merge branch " +
  "commit pipeline deploy rollback metric alert budget memory process thread worker queue event " +
  "stream buffer parser token block inline heading paragraph table column row diagram formula " +
  "vector matrix gradient sample signal window frame paint scroll cursor selection history undo " +
  "redo workspace folder file tab sidebar outline search theme focus export document version " +
  "team plan goal risk owner decision context summary detail example result benchmark baseline"
).split(" ");

function makeGen(seed) {
  const r = mulberry32(seed);
  const int = (a, b) => a + Math.floor(r() * (b - a + 1));
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const word = () => pick(WORDS);
  const words = (n) => Array.from({ length: n }, word).join(" ");
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  function inline() {
    const k = r();
    const w = words(int(1, 3));
    if (k < 0.18) return `**${w}**`;
    if (k < 0.32) return `*${w}*`;
    if (k < 0.44) return `\`${word()}_${word()}()\``;
    if (k < 0.54) return `[${w}](https://example.com/${word()}/${int(1, 999)})`;
    if (k < 0.62)
      return `$${pick(["x^2 + y^2 = r^2", "\\alpha + \\beta", "O(n \\log n)", "e^{i\\pi} + 1 = 0", "\\sum_{i=1}^{n} i"])}$`;
    if (k < 0.68) return `~~${w}~~`;
    return w;
  }
  function sentence() {
    const parts = [];
    const n = int(6, 16);
    for (let i = 0; i < n; i++) parts.push(r() < 0.12 ? inline() : word());
    return cap(parts.join(" ")) + pick([".", ".", ".", "?", "!"]);
  }
  const paragraph = () => Array.from({ length: int(2, 5) }, sentence).join(" ");
  function bulletList() {
    const out = [];
    for (let i = 0, n = int(3, 6); i < n; i++) {
      out.push(`- ${sentence()}`);
      if (r() < 0.25) out.push(`  - ${sentence()}`);
    }
    return out.join("\n");
  }
  const orderedList = () =>
    Array.from({ length: int(3, 5) }, (_, i) => `${i + 1}. ${sentence()}`).join("\n");
  const taskList = () =>
    Array.from(
      { length: int(2, 5) },
      () => `- [${r() < 0.4 ? "x" : " "}] ${cap(words(int(3, 8)))}`,
    ).join("\n");
  function table() {
    const cols = int(3, 5);
    const head = Array.from({ length: cols }, () => cap(word()));
    const rows = [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`];
    for (let i = 0, n = int(3, 7); i < n; i++) {
      rows.push(
        `| ${Array.from({ length: cols }, (_, c) => (c === 0 ? cap(words(2)) : r() < 0.5 ? String(int(1, 9999)) : word())).join(" | ")} |`,
      );
    }
    return rows.join("\n");
  }
  function code() {
    if (r() < 0.5) {
      const fn = `${word()}${cap(word())}`;
      return [
        "```js",
        `export function ${fn}(input, options = {}) {`,
        `  const ${word()} = input.map((item) => item.${word()} * ${int(2, 9)});`,
        `  if (options.${word()}) {`,
        `    return ${word()}.filter(Boolean);`,
        "  }",
        `  return { ${word()}: ${int(1, 100)}, total: input.length };`,
        "}",
        "```",
      ].join("\n");
    }
    return [
      "```python",
      `def ${word()}_${word()}(items: list[int]) -> dict:`,
      `    """${cap(words(5))}."""`,
      `    total = sum(x * ${int(2, 9)} for x in items)`,
      `    return {"${word()}": total, "count": len(items)}`,
      "```",
    ].join("\n");
  }
  function mermaid() {
    const a = cap(word()),
      b = cap(word()),
      c = cap(word()),
      d = cap(word());
    if (r() < 0.5)
      return [
        "```mermaid",
        "flowchart LR",
        `  A[${a}] --> B{${b}}`,
        `  B -->|yes| C[${c}]`,
        `  B -->|no| D[${d}]`,
        "  C --> E[Done]",
        "  D --> E",
        "```",
      ].join("\n");
    return [
      "```mermaid",
      "sequenceDiagram",
      `  participant ${a}`,
      `  participant ${b}`,
      `  ${a}->>${b}: ${words(2)}`,
      `  ${b}-->>${a}: ${words(2)}`,
      "```",
    ].join("\n");
  }
  function mathBlock() {
    return [
      "$$",
      pick([
        "\\int_0^1 x^2\\,dx = \\frac{1}{3}",
        "f(x) = \\sum_{k=0}^{\\infty} \\frac{x^k}{k!}",
        "\\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0}",
        "A = \\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}",
      ]),
      "$$",
    ].join("\n");
  }
  const quote = () => `> ${sentence()}\n> ${sentence()}`;
  let sectionNo = 0;
  function section(forceAll) {
    sectionNo += 1;
    const blocks = [`## ${sectionNo}. ${cap(words(int(2, 5)))}`, paragraph(), paragraph()];
    blocks.push(bulletList());
    if (forceAll || sectionNo % 2 === 0) blocks.push(table());
    blocks.push(`### ${cap(words(int(2, 4)))}`, paragraph());
    blocks.push(code());
    if (forceAll || sectionNo % 3 === 0) blocks.push(orderedList());
    if (forceAll || sectionNo % 4 === 0) blocks.push(taskList());
    if (forceAll || sectionNo % 2 === 1) blocks.push(mathBlock());
    if (forceAll || sectionNo % 5 === 0) blocks.push(mermaid());
    if (forceAll || sectionNo % 3 === 1) blocks.push(quote());
    blocks.push(paragraph());
    if (r() < 0.3) blocks.push("---");
    return blocks.join("\n\n");
  }
  return { section, cap, words };
}

const targets = [
  ["doc-10k.md", 10 * 1024],
  ["doc-100k.md", 100 * 1024],
  ["doc-1m.md", 1024 * 1024],
];
const manifest = {};
for (const [name, target] of targets) {
  const g = makeGen(0xc0ffee);
  let doc = `---\ntitle: Benchmark ${name}\ntags: [bench, fixture]\n---\n\n# Benchmark document ${name}\n\n`;
  let first = true;
  while (Buffer.byteLength(doc) < target) {
    doc += `${g.section(first)}\n\n`;
    first = false;
  }
  writeFileSync(join(outDir, name), doc);
  const counts = {
    bytes: Buffer.byteLength(doc),
    lines: doc.split("\n").length,
    headings: (doc.match(/^#{1,6} /gm) || []).length,
    tables: (doc.match(/^\| .* \|\n\| ---/gm) || []).length,
    codeBlocks: (doc.match(/^```(js|python)$/gm) || []).length,
    mermaid: (doc.match(/^```mermaid$/gm) || []).length,
    mathBlocks: (doc.match(/^\$\$$/gm) || []).length / 2,
    sha256: createHash("sha256").update(doc).digest("hex"),
  };
  manifest[name] = counts;
}
writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify(manifest, null, 2));
