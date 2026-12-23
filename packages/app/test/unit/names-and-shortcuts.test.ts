import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import { inlineScriptHashes } from "../../inline-script-hashes.ts";
import { downloadFileName, pastedImageName, pdfFileName } from "../../src/lib/file-names.ts";
import { detectOs, parseTooltip, shortcutTitle } from "../../src/lib/shortcuts.ts";

describe("file names", () => {
  test("PDF name comes from the title without .md and unsafe characters", () => {
    expect(pdfFileName("notes/Plan: Q3?.md")).toBe("notes-Plan- Q3-.pdf");
    expect(pdfFileName("  a   b  ")).toBe("a b.pdf");
    expect(pdfFileName("Markdown-OS")).toBe("document-export.pdf");
    expect(pdfFileName(".md")).toBe("document-export.pdf");
  });

  test("download name keeps markdown names and falls back when there is no file", () => {
    expect(downloadFileName("docs/a.markdown")).toBe("a.markdown");
    expect(downloadFileName("docs/readme")).toBe("readme.md");
    expect(downloadFileName(null)).toBe("markdown-os.md");
  });

  test("pasted images get an extension from their type", () => {
    expect(pastedImageName("image/jpeg", 3)).toBe("paste-3.jpg");
    expect(pastedImageName("image/svg+xml", 1)).toBe("paste-1.svg");
    expect(pastedImageName("application/octet-stream", 2)).toBe("paste-2.png");
  });
});

describe("shortcuts", () => {
  test("tooltips split label and keys, with Mod per platform", () => {
    expect(parseTooltip("Bold (Mod+B)", "macos")).toEqual({ label: "Bold", keys: ["Cmd", "B"] });
    expect(parseTooltip("Redo (Mod+Shift+Z)", "windows")).toEqual({
      label: "Redo",
      keys: ["Ctrl", "Shift", "Z"],
    });
    expect(parseTooltip("Close (Esc)", "linux")).toEqual({ label: "Close", keys: ["Esc"] });
    expect(parseTooltip("Path (deleted on disk)", "macos")).toEqual({
      label: "Path (deleted on disk)",
      keys: [],
    });
    expect(shortcutTitle("Italic (Mod+I)", "linux")).toBe("Italic (Ctrl+I)");
  });

  test("OS detection", () => {
    expect(detectOs("MacIntel", "")).toBe("macos");
    expect(detectOs("Win32", "")).toBe("windows");
    expect(detectOs("", "Mozilla/5.0 (X11; Linux x86_64)")).toBe("linux");
    expect(detectOs("Linux x86_64", "Mozilla/5.0 (Macintosh; Intel Mac OS X)")).toBe("linux");
  });
});

describe("CSP hashes", () => {
  test("hashes each inline script body and skips external and empty scripts", () => {
    const body = 'document.documentElement.dataset.theme="dark"';
    const html = `<script>${body}</script><script type="module" src="/main.js"></script><script> </script>`;
    const expected = createHash("sha256").update(body).digest("base64");
    expect(inlineScriptHashes(html)).toEqual([`'sha256-${expected}'`]);
  });
});
