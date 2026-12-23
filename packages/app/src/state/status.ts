import { computed, signal } from "@preact/signals";

export type StatusTone = "idle" | "saving" | "saved" | "error";

export interface Status {
  text: string;
  tone: StatusTone;
}

/** The text of the save status area, next to Undo/Redo. */
export class StatusStore {
  private readonly current = signal<Status>({ text: "Idle", tone: "idle" });
  /** Live sync with the local server is down. Shown until it comes back. */
  readonly offline = signal(false);

  readonly shown = computed<Status>(() =>
    this.offline.value ? { text: "Realtime sync unavailable", tone: "error" } : this.current.value,
  );

  /** Read the text currently set (ignoring the offline override). */
  get text(): string {
    return this.current.value.text;
  }

  snapshot(): Status {
    return this.current.value;
  }

  restore(status: Status): void {
    this.current.value = status;
  }

  set(text: string, tone: StatusTone = "idle"): void {
    this.current.value = { text, tone };
  }

  saving(text = "Saving..."): void {
    this.set(text, "saving");
  }

  saved(text: string): void {
    this.set(text, "saved");
  }

  error(text: string): void {
    this.set(text, "error");
  }
}
