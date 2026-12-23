import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { inlineScriptHashesPlugin } from "./inline-script-hashes.ts";

const kinds = ["web", "desktop", "cli"] as const;
const { version } = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as {
  version: string;
};

export default defineConfig(({ mode }) => {
  const kind = kinds.find((k) => k === mode) ?? "web";
  const noUrlCodec = fileURLToPath(new URL("./no-url-codec.ts", import.meta.url));
  return {
    root: fileURLToPath(new URL(".", import.meta.url)),
    base: kind === "web" ? "/app/" : "/",
    define: { __PLATFORM__: JSON.stringify(kind), __APP_VERSION__: JSON.stringify(version) },
    resolve: {
      alias: {
        "#platform": fileURLToPath(new URL(`./src/platform/${kind}.ts`, import.meta.url)),
        mdurl: noUrlCodec,
        "punycode.js": noUrlCodec,
      },
    },
    plugins: [inlineScriptHashesPlugin()],
    build: {
      outDir: `dist/${kind}`,
      emptyOutDir: true,
      target: ["chrome111", "safari16.4"],
      // Everything above this size is a lazy chunk (mermaid, katex); the entry is budgeted in CI.
      chunkSizeWarningLimit: 700,
      sourcemap: false,
      rolldownOptions: {
        // Everything the first screen runs in one file: one request instead of a dozen.
        output: { codeSplitting: { groups: [{ name: "startup", tags: ["$initial"] }] } },
      },
    },
    server: { port: 5173, strictPort: true },
    clearScreen: false,
  };
});
