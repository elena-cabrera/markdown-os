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
 * whitespace at the edges of a block or of emphasis, inline math or HTML with no source, footnote
 * references whose definition is gone, raw HTML or definitions that would not read as
 * themselves, a table's first row as its header, the alignment of a cell outside its column,
 * and a tight list whose blocks cannot all sit with no blank line between them; `sameContent`
 * adds how things are written (markup attributes, escapes, entities, soft breaks, tags as marks
 * or as raw tags, indentation of raw HTML and definitions that means nothing, a carriage return
 * in code or math as a line break, a TeX comment ending a line of inline math written on one
 * line, a vertical tab at the edge of a cell). A list's tightness counts only where both lists
 * show it. Blocks next to an edit may be written again only as `keepsUntouched`
 * (`fuzz/oracles.ts`) says.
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

/** Cases that once failed, each replayed alone: `mode seed:case`. */
const FOUND = [
  "patch 99:6847",
  "patch 1301:52299",
  "patch 1303:22858",
  "patch 1401:27433",
  "patch 1401:77192",
  "patch 1402:44090",
  "patch 1402:45591",
  "patch 1403:19339",
  "patch 1403:22925",
  "patch 1503:52192",
  "patch 51723:12471",
  "patch 88213:10827",
  "patch 88213:25296",
  "grammar 1401:4869",
  "grammar 1401:13916",
  "grammar 1402:961",
  "grammar 1402:81070",
  "grammar 88213:24691",
  "schema 1401:203",
  "schema 1401:29653",
  "schema 1401:57034",
  "schema 1401:99617",
  "schema 1501:51794",
  "schema 1502:17884",
  "schema 1502:82237",
  "schema 1502:83643",
  "schema 1503:77641",
  "schema 1503:95927",
];

describe("fuzz cases found before", () => {
  it.each(FOUND)("%s", (label) => {
    const [mode, seed, first] = label.split(/[ :]/) as [Mode, string, string];
    const failures = fuzz({
      mode,
      seed: Number(seed),
      cases: 1,
      first: Number(first),
      files: FILES,
    });
    expect(failures.map(report)).toEqual([]);
  });
});
