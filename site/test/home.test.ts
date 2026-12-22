import assert from "node:assert/strict";
import { test } from "node:test";
import { home } from "../src/pages/home.ts";
import { WEB_APP_PATH } from "../src/product.ts";

const site = {
  url: (file: string) => `/assets/${file}`,
  css: "",
  codeFontCss: "",
  preload: [],
  detectOs: "",
  // Every capture exists, at one width.
  images: new Proxy({}, { get: () => ({ width: 100, height: 100, widths: [100] }) }),
};
const downloads = [
  { os: "mac" as const, href: "/mac.dmg" },
  { os: "windows" as const, href: "/setup.exe" },
];

test("both download blocks offer every installer and the web app", () => {
  const page = home(site, downloads, null);
  const blocks = [...page.matchAll(/<div class="actions">([\s\S]*?)<\/div>/g)];
  assert.equal(blocks.length, 2);
  for (const [, block = ""] of blocks) {
    const links = [...block.matchAll(/<a class="[^"]+" href="([^"]+)"/g)].map((link) => link[1]);
    assert.deepEqual(links, ["/mac.dmg", "/setup.exe", WEB_APP_PATH]);
  }
});

test("the footer links to the License", () => {
  assert.match(home(site, downloads, null), /<li><a href="[^"]*\/LICENSE">License<\/a><\/li>/);
});
