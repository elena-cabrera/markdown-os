/**
 * `node scripts/version.ts` prints the release version and fails if any manifest disagrees.
 * `node scripts/version.ts set 2.1.0` writes it to every manifest at once.
 */
import { currentVersion, setVersion } from "./versions.ts";

const [command, version] = process.argv.slice(2);

try {
  if (command === undefined) {
    console.log(currentVersion());
  } else if (command === "set" && version !== undefined) {
    const changed = setVersion(version);
    console.log(changed.length > 0 ? `Set ${version} in ${changed.join(", ")}` : "No changes");
  } else {
    throw new Error("Usage: node scripts/version.ts [set <version>]");
  }
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}
