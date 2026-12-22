import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const kinds = ["web", "desktop", "cli"] as const;

export default defineConfig(({ mode }) => {
  const kind = kinds.find((k) => k === mode) ?? "web";
  return {
    root: fileURLToPath(new URL(".", import.meta.url)),
    base: kind === "web" ? "/app/" : "/",
    define: { __PLATFORM__: JSON.stringify(kind) },
    resolve: {
      alias: {
        "#platform": fileURLToPath(new URL(`./src/platform/${kind}.ts`, import.meta.url)),
      },
    },
    build: {
      outDir: `dist/${kind}`,
      emptyOutDir: true,
      target: ["chrome111", "safari16.4"],
      // Everything above this size is a lazy chunk (mermaid, katex); the entry is budgeted in CI.
      chunkSizeWarningLimit: 700,
      sourcemap: false,
    },
    server: { port: 5173, strictPort: true },
    clearScreen: false,
  };
});
