import { render } from "preact";
import { page } from "vitest/browser";
import { startApp } from "../../src/app.tsx";
import type { App } from "../../src/ui/app-context.ts";
import { createEditor } from "../support/fake-editor-module.ts";
import { MemoryPlatform } from "../support/memory-platform.ts";
import "../../src/styles/index.css";

let current: { root: HTMLElement; stop: AbortController } | null = null;

/**
 * Starts the whole shell over an in-memory folder, replacing the app of the previous test.
 * `setUp` adds to the platform before the app starts.
 */
export async function mountApp(
  files: Record<string, string>,
  setUp: (platform: MemoryPlatform) => void = () => {},
): Promise<{ app: App; platform: MemoryPlatform }> {
  if (current) {
    current.stop.abort();
    render(null, current.root);
    current.root.remove();
  }
  await page.viewport(1280, 800);
  localStorage.clear();
  document.documentElement.dataset.theme = "light";
  const root = document.createElement("div");
  document.body.append(root);
  current = { root, stop: new AbortController() };
  const platform = new MemoryPlatform(files);
  setUp(platform);
  const app = await startApp({ platform, createEditor, root, signal: current.stop.signal });
  return { app, platform };
}

export function editorText(): HTMLTextAreaElement {
  const textarea = document.querySelector<HTMLTextAreaElement>("textarea.fake-editor");
  if (!textarea) throw new Error("no editor");
  return textarea;
}
