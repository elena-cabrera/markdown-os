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

test("the hero offers the web app, every installer and all releases", () => {
  const page = home(site, downloads);
  const [, hero = ""] = /<div class="actions">([\s\S]*?)<a class="github"/.exec(page) ?? [];
  const links = [...hero.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(?:<svg[\s\S]*?<\/svg>)?([^<]+)/g)];
  assert.deepEqual(
    links.map(([, href, label]) => `${label} ${href}`),
    [
      `Try online ${WEB_APP_PATH}`,
      "Download /mac.dmg",
      "Download /setup.exe",
      "Download /downloads",
      "Download for macOS /mac.dmg",
      "Download for Windows (64-bit) /setup.exe",
      "All releases /downloads",
    ],
  );
});

test("the footer links to the License", () => {
  assert.match(home(site, downloads), /<li><a href="[^"]*\/LICENSE">License<\/a><\/li>/);
});
