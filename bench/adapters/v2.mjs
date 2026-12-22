// Adapter for Markdown-OS v2 (ProseMirror editor) served by the `markdown-os` binary in folder mode.
// The app has no benchmark hooks, so everything here goes through the UI a user would touch.
// No `serialize`: the CLI build has no page-side way to ask for the markdown it saves. The
// byte-exact round trip is covered by packages/editor/test/corpus and e2e/cli/round-trip.spec.ts.

export default {
  name: "v2-rust-cli-prosemirror",

  initScript: () => {
    window.__bench = { docReady: [] };
  },

  // The token link printed by the CLI; it sets the session cookie on every fresh context.
  shellUrl: (base) => base,

  shellReady: () => Boolean(document.querySelector("[role=tree] .tree-file")?.offsetHeight),

  // The text the editor shows (not the source length) is what `chars` counts here.
  docReady: (minChars) => {
    const ed = document.querySelector(".ProseMirror");
    const last = window.__bench.docReady.at(-1);
    return Boolean(ed?.isContentEditable && ed.offsetHeight > 0 && last && last.chars >= minChars);
  },

  // Clicks the file in the tree; resolves on the first frame where the editor shows it.
  openInApp: async (name) => {
    const t0 = performance.now();
    const item = [...document.querySelectorAll(".tree-file")].find(
      (el) => el.dataset.tooltip === name,
    );
    item.click();
    const editor = () => document.querySelector(".ProseMirror");
    for (;;) {
      await new Promise((r) => requestAnimationFrame(r));
      const shown =
        document.querySelector(".tree-file[aria-current=page]")?.dataset.tooltip === name;
      const chars = editor()?.textContent.length ?? 0;
      if (shown && chars > 0) {
        window.__bench.docReady.push({ t0, t: performance.now(), chars });
        return;
      }
    }
  },

  editorSelector: ".ProseMirror",
  scrollSelector: ".editor-scroll",
  paragraphSelector: ".ProseMirror > p",
};
