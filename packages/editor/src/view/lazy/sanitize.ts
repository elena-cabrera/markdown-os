import type { DOMPurify } from "dompurify";

let purifier: Promise<DOMPurify> | null = null;

/** Sanitise untrusted HTML with DOMPurify, loaded on first use. */
export async function sanitizeHtml(html: string): Promise<string> {
  purifier ??= import("dompurify").then((module) => module.default);
  const purify = await purifier;
  return purify.sanitize(html, { FORBID_TAGS: ["style", "form", "input", "button", "textarea"] });
}
