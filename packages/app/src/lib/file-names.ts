import { basename, isMarkdownPath } from "./paths.ts";

const APP_TITLE = "Markdown-OS";

/** PDF name from the window title: without `.md`, unsafe characters replaced, whitespace collapsed. */
export function pdfFileName(title: string): string {
  const stem = title
    .trim()
    .replace(/\.md$/i, "")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  return !stem || title.trim() === APP_TITLE ? "document-export.pdf" : `${stem}.pdf`;
}

/** Name of the file the web "Download" button saves. */
export function downloadFileName(path: string | null): string {
  const name = path ? basename(path) : "";
  if (!name) return "markdown-os.md";
  return isMarkdownPath(name) ? name : `${name}.md`;
}

/** Name for a pasted image that has none, from its MIME type. */
export function pastedImageName(type: string, counter: number): string {
  const subtype = type.split("/")[1]?.split("+")[0] ?? "";
  const extensions: Record<string, string> = {
    png: "png",
    jpeg: "jpg",
    jpg: "jpg",
    gif: "gif",
    webp: "webp",
    svg: "svg",
    bmp: "bmp",
    "x-icon": "ico",
    "vnd.microsoft.icon": "ico",
  };
  return `paste-${counter}.${extensions[subtype] ?? "png"}`;
}
