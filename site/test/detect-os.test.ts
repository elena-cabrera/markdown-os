import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const script = readFileSync(new URL("../src/detect-os.js", import.meta.url), "utf8");

interface Navigator {
  userAgent: string;
  platform: string;
  maxTouchPoints?: number;
  userAgentData?: { platform: string };
}

function detect(navigator: Navigator): string | undefined {
  const documentElement = { dataset: {} as Record<string, string> };
  runInNewContext(script, {
    navigator: { maxTouchPoints: 0, ...navigator },
    document: { documentElement },
  });
  return documentElement.dataset.os;
}

const UA = {
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
  windows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36",
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Mobile Safari/537.36",
  linux:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36",
};

test("desktop Safari and Chrome on a Mac are macOS", () => {
  assert.equal(detect({ userAgent: UA.mac, platform: "MacIntel" }), "mac");
  assert.equal(
    detect({ userAgent: UA.mac, platform: "MacIntel", userAgentData: { platform: "macOS" } }),
    "mac",
  );
});

test("Windows is Windows", () => {
  assert.equal(
    detect({ userAgent: UA.windows, platform: "Win32", userAgentData: { platform: "Windows" } }),
    "windows",
  );
});

test("iPhone, iPad and Android are phones, not desktops", () => {
  assert.equal(detect({ userAgent: UA.iphone, platform: "iPhone", maxTouchPoints: 5 }), "mobile");
  // iPadOS asks for desktop sites: it reports a Mac, but a Mac has no touch screen.
  assert.equal(detect({ userAgent: UA.mac, platform: "MacIntel", maxTouchPoints: 5 }), "mobile");
  assert.equal(
    detect({
      userAgent: UA.android,
      platform: "Linux armv8l",
      userAgentData: { platform: "Android" },
    }),
    "mobile",
  );
});

test("Linux and unknown systems get the web app", () => {
  assert.equal(
    detect({ userAgent: UA.linux, platform: "Linux x86_64", userAgentData: { platform: "Linux" } }),
    "other",
  );
  assert.equal(detect({ userAgent: "", platform: "" }), "other");
});
