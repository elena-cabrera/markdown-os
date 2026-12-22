/** What a Saver saves: one document. */
export interface SaveTarget {
  /** True while there are edits the last write does not contain. */
  isDirty(): boolean;
  /** Write the current content. Handles its own errors. */
  write(): Promise<void>;
}

export interface SaverTiming {
  /** Quiet time after the last edit before writing. */
  debounceMs: number;
  /** Longest time an edit waits while the user keeps typing. */
  maxWaitMs: number;
}

export const DEFAULT_TIMING: SaverTiming = { debounceMs: 400, maxWaitMs: 2000 };

/**
 * Schedules the writes of one document: debounced after edits, never more than one in flight.
 * Writes run in order on a chain; a write starts only if the document is still dirty then.
 */
export class Saver {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private firstEditAt: number | null = null;
  private chain: Promise<void> = Promise.resolve();
  private queued: Promise<void> | null = null;
  private writing = false;

  constructor(
    private readonly target: SaveTarget,
    private readonly timing: SaverTiming = DEFAULT_TIMING,
  ) {}

  /** The document was edited: save soon. */
  edited(): void {
    const now = Date.now();
    this.firstEditAt ??= now;
    const waited = now - this.firstEditAt;
    const delay = Math.max(0, Math.min(this.timing.debounceMs, this.timing.maxWaitMs - waited));
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      this.firstEditAt = null;
      void this.enqueue();
    }, delay);
  }

  /** Save now. Resolves when no write is pending; true when the document is clean then. */
  async flush(): Promise<boolean> {
    if (this.timer || this.target.isDirty() || this.writing) {
      this.clearTimer();
      await this.enqueue();
    }
    return !this.target.isDirty();
  }

  /** True while a write is scheduled or running. */
  get busy(): boolean {
    return this.timer !== null || this.writing || this.queued !== null;
  }

  /** Forget the scheduled write (the document is being closed or deleted). */
  cancel(): void {
    this.clearTimer();
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.firstEditAt = null;
  }

  private enqueue(): Promise<void> {
    if (this.queued) return this.queued;
    const step = this.chain.then(async () => {
      this.queued = null;
      if (!this.target.isDirty()) return;
      this.writing = true;
      try {
        await this.target.write();
      } finally {
        this.writing = false;
      }
    });
    this.queued = step;
    this.chain = step.catch(() => undefined);
    return step;
  }
}
