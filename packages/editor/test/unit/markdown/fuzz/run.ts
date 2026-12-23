/**
 * Fuzz sessions: a document, a few random transactions, and every promise of the engine checked
 * after each one. Four modes:
 *  - grammar: markdown generated from a grammar of every construct;
 *  - real: windows of real files, half of them mutated;
 *  - schema: documents built in the editor (no source), written fresh, then edited;
 *  - patch: a file changed on disk, applied as a patch, then edited.
 */
import type { Node } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { fixTables } from "prosemirror-tables";
import { Transform } from "prosemirror-transform";
import {
  parseMarkdown,
  patchFromText,
  type SourceMap,
  serializeMarkdown,
  toMarkdown,
} from "../../../../src/markdown/index.ts";
import { schemaDocument } from "./documents.ts";
import { randomEdit } from "./edits.ts";
import { excerpt, grammarDocument, mutate } from "./markdown.ts";
import { checkWrite, difference, keepsUntouched, undoAll } from "./oracles.ts";
import { int, pick, type Rng, random } from "./random.ts";

export type Mode = "grammar" | "real" | "schema" | "patch";

export interface Failure {
  check:
    | "crash"
    | "round trip"
    | "fresh"
    | "patch"
    | "text"
    | "content"
    | "stable"
    | "locality"
    | "revert";
  /** `mode seed:case`, enough to replay it. */
  label: string;
  ops: string[];
  before: string;
  after: string;
  /** For text and content failures: the blocks that differ. */
  where?: string;
}

/** A document the schema accepts: edits that break it are not ones the editor can make. */
function valid(doc: Node): boolean {
  try {
    doc.check();
    return true;
  } catch {
    return false;
  }
}

/**
 * Pads every table to a rectangle, as the editor's table plugin does after each transaction
 * (`fixTables`): splitting or joining tables leaves rows of other widths.
 */
function padTables(tr: Transform): void {
  const fixed = fixTables(EditorState.create({ doc: tr.doc }));
  if (fixed) for (const step of fixed.steps) tr.step(step);
}

class Session {
  readonly failures: Failure[] = [];
  private readonly rng: Rng;
  private readonly label: string;

  constructor(rng: Rng, label: string) {
    this.rng = rng;
    this.label = label;
  }

  private fail(
    check: Failure["check"],
    ops: string[],
    before: string,
    after: string,
    where?: string,
  ): void {
    this.failures.push({ check, label: this.label, ops, before, after, where });
  }

  /** Runs `edits` random transactions, checking each output, then undoes them all. */
  private edit(tr: Transform, source: SourceMap, text: string, edits: number): void {
    const ops: string[] = [];
    for (let i = 0; i < edits; i++) {
      const op = randomEdit(this.rng, tr);
      if (!op) continue;
      if (!valid(tr.doc)) return;
      padTables(tr);
      ops.push(op);
      const out = serializeMarkdown(tr.doc, source);
      const broken = checkWrite(tr.doc, out);
      if (broken) {
        this.fail(broken, ops, text, out, difference(tr.doc, out));
        return;
      }
      const again = parseMarkdown(out);
      if (serializeMarkdown(again.doc, again.source) !== out) {
        this.fail("stable", ops, text, out);
        return;
      }
      if (!keepsUntouched(tr.docs[0] ?? tr.doc, tr.doc, source, out)) {
        this.fail("locality", ops, text, out);
        return;
      }
    }
    const reverted = serializeMarkdown(undoAll(tr), source);
    if (reverted !== text) this.fail("revert", ops, text, reverted);
  }

  markdown(text: string): void {
    const { doc, source } = parseMarkdown(text);
    const out = serializeMarkdown(doc, source);
    if (out !== text) this.fail("round trip", [], text, out);
    else this.edit(new Transform(doc), source, text, 1 + int(this.rng, 8));
  }

  fresh(doc: Node): void {
    const text = toMarkdown(doc);
    if (checkWrite(doc, text)) this.fail("fresh", [], doc.toString(), text, difference(doc, text));
    else this.markdown(text);
  }

  patch(before: string, after: string): void {
    const first = parseMarkdown(before);
    const patch = patchFromText(first.doc, after);
    const tr = new Transform(first.doc);
    let from = 0;
    for (let i = 0; i < patch.from; i++) from += first.doc.child(i).nodeSize;
    let to = from;
    for (let i = patch.from; i < patch.to; i++) to += first.doc.child(i).nodeSize;
    tr.replaceWith(from, to, patch.nodes);
    tr.setDocAttribute("frontmatter", patch.frontmatter);
    const out = serializeMarkdown(tr.doc, patch.source);
    if (out !== after) this.fail("patch", [], before, out);
    else this.edit(new Transform(tr.doc), patch.source, after, 3);
  }
}

export interface FuzzOptions {
  mode: Mode;
  seed: number;
  cases: number;
  /** Texts for the real and patch modes. */
  files: readonly string[];
  /** Stops after this many failures. */
  maxFailures?: number;
  /** First case to run, to replay one alone. */
  first?: number;
}

/** Runs `cases` seeded sessions and returns what failed. */
export function fuzz(options: FuzzOptions): Failure[] {
  const { mode, seed, cases, files, maxFailures = 20, first = 0 } = options;
  const failures: Failure[] = [];
  for (let n = first; n < first + cases && failures.length < maxFailures; n++) {
    // One stream per case, so any case replays on its own.
    const rng = random(Math.imul(seed, 0x9e3779b1) + n);
    const label = `${mode} ${seed}:${n}`;
    const session = new Session(rng, label);
    try {
      if (mode === "grammar") session.markdown(grammarDocument(rng));
      else if (mode === "real") {
        const text = excerpt(rng, pick(rng, files));
        session.markdown(rng() < 0.5 ? text : mutate(rng, text, 1 + int(rng, 6)));
      } else if (mode === "schema") session.fresh(schemaDocument(rng));
      else {
        const text = rng() < 0.5 ? grammarDocument(rng) : excerpt(rng, pick(rng, files));
        session.patch(text, mutate(rng, text, 1 + int(rng, 4)));
      }
    } catch (error) {
      const stack = error instanceof Error ? (error.stack ?? error.message) : String(error);
      failures.push({ check: "crash", label, ops: [], before: "", after: "", where: stack });
    }
    failures.push(...session.failures);
  }
  return failures;
}
