/**
 * Repository hygiene, over the files git tracks: every path can be checked out on Windows,
 * no dependencies or build output are committed, no file is over 5 MB, and every manifest
 * carries the same version. Prints every problem and exits 1 if there is one.
 */
import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { join } from "node:path";
import { currentVersion, ROOT } from "./versions.ts";

const MAX_BYTES = 5 * 1024 * 1024;
const GENERATED_DIRS = new Set([
  "node_modules",
  "dist",
  "target",
  "test-results",
  "playwright-report",
  "__pycache__",
  ".vitest",
]);
const WINDOWS_FORBIDDEN = /[<>:"|?*\\]/;
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i;

function windowsProblem(path: string): string | undefined {
  for (const part of path.split("/")) {
    const control = [...part].some((char) => (char.codePointAt(0) ?? 0) < 32);
    if (control || WINDOWS_FORBIDDEN.test(part)) return "has a character Windows does not allow";
    if (WINDOWS_RESERVED.test(part)) return `uses the reserved Windows name "${part}"`;
    if (/[. ]$/.test(part)) return "has a name ending in a dot or a space";
  }
  return undefined;
}

function problemsOf(files: string[]): string[] {
  const problems: string[] = [];
  const byFoldedCase = new Map<string, string>();
  for (const file of files) {
    const windows = windowsProblem(file);
    if (windows) problems.push(`${file} ${windows}`);

    const folded = file.toLowerCase();
    const twin = byFoldedCase.get(folded);
    if (twin) problems.push(`${file} and ${twin} differ only in case`);
    byFoldedCase.set(folded, file);

    const generated = file.split("/").find((part) => GENERATED_DIRS.has(part));
    if (generated) problems.push(`${file} is inside ${generated}/, which is generated`);
    if (file.endsWith(".tsbuildinfo")) problems.push(`${file} is generated`);

    const size = sizeOf(file);
    if (size > MAX_BYTES) {
      problems.push(`${file} is ${(size / 1024 / 1024).toFixed(1)} MB (limit 5 MB)`);
    }
  }
  try {
    currentVersion();
  } catch (error) {
    problems.push((error as Error).message);
  }
  return problems;
}

/** Zero for a tracked file deleted from the working tree. */
function sizeOf(file: string): number {
  try {
    return statSync(join(ROOT, file)).size;
  } catch {
    return 0;
  }
}

const files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" })
  .split("\0")
  .filter(Boolean);
const problems = problemsOf(files);
if (problems.length > 0) {
  console.error(`Repository hygiene: ${problems.length} problem(s)\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(`Repository hygiene: ${files.length} tracked files, version ${currentVersion()}`);
