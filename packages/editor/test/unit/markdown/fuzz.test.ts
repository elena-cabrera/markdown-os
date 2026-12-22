/**
 * Seeded fuzzing of the engine (see `fuzz/run.ts` for the modes and the checks). The default
 * budget keeps the suite fast; a nightly job sets FUZZ_CASES (cases per mode) and FUZZ_SEED.
 * A failure names its `mode seed:case`, which replays alone.
 */
import { describe, expect, it } from "vitest";
import { type Failure, fuzz, type Mode } from "./fuzz/run.ts";
import { corpusFiles } from "./helpers.ts";

const CASES = Number(process.env.FUZZ_CASES ?? 250);
const SEED = Number(process.env.FUZZ_SEED ?? 20261222);
// The largest corpus file only slows the windows down: its constructs are in the others.
const FILES = corpusFiles()
  .filter((file) => file.text.length < 50_000)
  .map((file) => file.text);

function report(failure: Failure): string {
  const lines = [`${failure.label} [${failure.check}] after: ${failure.ops.join(", ")}`];
  if (failure.where) lines.push(failure.where.slice(0, 2000));
  lines.push(
    `--- before\n${failure.before.slice(0, 2000)}`,
    `--- after\n${failure.after.slice(0, 2000)}`,
  );
  return lines.join("\n");
}

/**
 * Every mode must pass every check. What markdown cannot hold is not a failure, but only as the
 * engine's `written` (`src/markdown/reading.ts`) states it, one rule per thing: blank paragraphs,
 * whitespace at the edges of a block or of emphasis, inline math with no TeX, footnote
 * references whose definition is gone, raw HTML or definitions that would not read as
 * themselves, and the alignment of a cell outside its column; `sameContent` adds how things are
 * written (markup attributes, escapes, entities, soft breaks, tags as marks or as raw tags).
 * Blocks next to an edit may be written again only as `keepsUntouched` (`fuzz/oracles.ts`) says.
 */
const MODES: Mode[] = ["real", "schema", "patch", "grammar"];

describe(`fuzz: ${CASES} cases per mode, seed ${SEED}`, () => {
  const timeout = Math.max(10_000, CASES * 50);
  for (const mode of MODES) {
    it(
      mode,
      () => {
        const failures = fuzz({ mode, seed: SEED, cases: CASES, files: FILES, maxFailures: 1e9 });
        expect(failures.slice(0, 5).map(report)).toEqual([]);
      },
      timeout,
    );
  }
});
