import { readFileSync } from "node:fs";
import type { CDPSession, Page } from "@playwright/test";
import { app } from "../support/app.ts";
import { expect, test } from "../support/cli.ts";

const big = readFileSync(new URL("../../bench/fixtures/doc-100k.md", import.meta.url), "utf8");

interface Usage {
  heapMB: number;
  /** HTML elements in a heap snapshot, attached or detached. */
  elements: number;
  listeners: number;
}

async function snapshotElements(cdp: CDPSession): Promise<number> {
  let json = "";
  const onChunk = ({ chunk }: { chunk: string }) => {
    json += chunk;
  };
  cdp.on("HeapProfiler.addHeapSnapshotChunk", onChunk);
  await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
  cdp.off("HeapProfiler.addHeapSnapshotChunk", onChunk);
  const { snapshot, nodes, strings } = JSON.parse(json);
  const fields: string[] = snapshot.meta.node_fields;
  const name = fields.indexOf("name");
  let count = 0;
  for (let i = 0; i < nodes.length; i += fields.length) {
    if (/^(Detached )?HTML\w*Element$/.test(strings[nodes[i + name]])) count++;
  }
  return count;
}

/** Live JS heap, HTML elements and event listeners after two full garbage collections. */
async function usage(cdp: CDPSession): Promise<Usage> {
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.collectGarbage");
  const { metrics } = await cdp.send("Performance.getMetrics");
  const value = (metric: string) => metrics.find((m) => m.name === metric)?.value ?? 0;
  return {
    heapMB: value("JSHeapUsedSize") / 2 ** 20,
    elements: await snapshotElements(cdp),
    listeners: value("JSEventListeners"),
  };
}

async function openAndClose(page: Page): Promise<void> {
  const ui = app(page);
  await ui.treeItem("big.md").click();
  await expect(ui.tabs).toHaveText(["small.md", "big.md"]);
  await expect(ui.editor).toContainText("Benchmark document doc-100k.md");
  await page.getByRole("button", { name: "Close big.md" }).click();
  await expect(ui.tabs).toHaveText(["small.md"]);
}

test("closing tabs releases their documents", async ({ page, folder, open }) => {
  test.setTimeout(180_000);
  folder.write("big.md", big);
  folder.write("small.md", "# Small\n");
  const { url } = await open();
  await page.goto(`${url}&file=small.md`);
  await expect(app(page).block("h1", "Small")).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");

  // Two cycles first, so caches and lazily loaded code are in place before the baseline.
  for (let i = 0; i < 2; i++) await openAndClose(page);
  const before = await usage(cdp);
  for (let i = 0; i < 50; i++) await openAndClose(page);
  const after = await usage(cdp);

  // One open 100 KB document holds about 2 MB of heap and 3000 HTML elements, so 50 leaked
  // documents would be 100 MB and 150000 elements. The heap still grows a little from
  // compiled code and the browser's performance entry buffers.
  expect(after.elements - before.elements).toBeLessThan(100);
  expect(after.listeners - before.listeners).toBeLessThan(50);
  expect(after.heapMB - before.heapMB).toBeLessThan(4);
});
