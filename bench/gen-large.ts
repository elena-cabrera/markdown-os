/**
 * Writes the scaling documents next to the fixtures they are run with:
 *   node bench/gen-large.ts <dir>   ->  <dir>/small-1m.md, <dir>/doc-5m.md and a copy of the fixtures
 * Then `run-web-v2.mjs --fixtures-dir <dir> --fixtures doc-1m.md,small-1m.md,doc-5m.md`.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { repeated, smallBlocks } from "./lib/large-docs.ts";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: node bench/gen-large.ts <dir>");
  process.exit(2);
}
const fixtures = join(import.meta.dirname, "fixtures");
mkdirSync(dir, { recursive: true });
for (const name of ["doc-10k.md", "doc-100k.md", "doc-1m.md"])
  copyFileSync(join(fixtures, name), join(dir, name));
writeFileSync(join(dir, "small-1m.md"), smallBlocks(1024 * 1024));
writeFileSync(
  join(dir, "doc-5m.md"),
  repeated(readFileSync(join(fixtures, "doc-1m.md"), "utf8"), 5),
);
