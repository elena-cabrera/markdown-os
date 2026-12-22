import { createEditor } from "@markdown-os/editor";
import createPlatform from "#platform";
import { startApp } from "./app.tsx";
import type { Platform } from "./platform/types.ts";
import "@markdown-os/editor/editor.css";
import "./styles/index.css";

const root = document.getElementById("app");
if (!root) throw new Error("index.html has no #app");

let platform: Platform;
try {
  platform = await createPlatform();
  await startApp({ platform, createEditor, root });
} catch (error) {
  const message = root.querySelector(".boot-message");
  if (message)
    message.textContent = `Markdown-OS could not start: ${error instanceof Error ? error.message : error}`;
  throw error;
}

// After the first frame with the document is painted, the shell may show its window. A page
// nobody can see (a window behind a full-screen app) paints no frames, so it is ready at once.
const booted = () => {
  document.documentElement.classList.remove("booting");
  platform.ready?.();
};
if (document.visibilityState === "hidden") setTimeout(booted);
else requestAnimationFrame(() => setTimeout(booted));
