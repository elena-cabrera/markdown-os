import type { Os } from "../types.ts";

/** Image sources the webview can load directly. Anything else is a path in the workspace. */
const DIRECT_IMAGE = /^(https?:|data:image\/|blob:|\/\/)/i;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * Workspace images come from the shell's `mdimg` scheme (apps/desktop/src-tauri/src/images.rs),
 * which keeps them inside the workspace. WebView2 only allows custom schemes as http hosts.
 */
export function imageUrl(os: Os, docPath: string, src: string): string {
  if (DIRECT_IMAGE.test(src)) return src;
  if (URL_SCHEME.test(src)) return "";
  const query = new URLSearchParams({ doc: docPath, src }).toString();
  return os === "windows" ? `http://mdimg.localhost/?${query}` : `mdimg://localhost/?${query}`;
}
