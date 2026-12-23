/** Refreshes data/releases.json, the fallback the build uses when the GitHub API is unavailable. */
import { writeFile } from "node:fs/promises";
import { fetchFromGitHub, SNAPSHOT } from "../src/releases.ts";

const releases = await fetchFromGitHub();
await writeFile(SNAPSHOT, `${JSON.stringify(releases, null, 2)}\n`);
console.log(`Wrote ${releases.length} releases, newest ${releases[0]?.version}`);
