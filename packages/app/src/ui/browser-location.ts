import type { PageLocation } from "../state/workspace.ts";

/** `?file=` in the address bar (replaced, never pushed) and the window title. */
export const browserLocation: PageLocation = {
  fileParam: () => new URLSearchParams(window.location.search).get("file"),
  setFileParam(path) {
    const url = new URL(window.location.href);
    if (path) url.searchParams.set("file", path);
    else url.searchParams.delete("file");
    if (url.href !== window.location.href) history.replaceState(history.state, "", url);
  },
  setTitle(title) {
    document.title = title;
  },
};
