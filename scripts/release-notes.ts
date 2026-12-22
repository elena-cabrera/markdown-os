/**
 * `node scripts/release-notes.ts <version>` prints the CHANGELOG.md section of that version
 * (the text under its `## <version> (<date>)` heading). It fails when there is none, or when the
 * heading still says "unreleased".
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./versions.ts";

const version = process.argv[2]?.replace(/^v/, "");
if (!version) {
  console.error("Usage: node scripts/release-notes.ts <version>");
  process.exit(1);
}
const changelog = readFileSync(join(ROOT, "CHANGELOG.md"), "utf8");
const sections = changelog.split(/^## /m).slice(1);
const section = sections.find((text) => text.split(/[\s(]/, 1)[0] === version);
const heading = section?.slice(0, section.indexOf("\n")) ?? "";
const notes = section?.slice(heading.length + 1).trim();
if (/unreleased/i.test(heading)) {
  console.error(`CHANGELOG.md still marks ${version} as unreleased: put the release date there`);
  process.exit(1);
}
if (!notes) {
  console.error(`CHANGELOG.md has no notes under "## ${version}"`);
  process.exit(1);
}
console.log(notes);
