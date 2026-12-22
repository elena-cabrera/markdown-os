import type { FormDialog, FormField } from "@markdown-os/editor";
import { signal } from "@preact/signals";

export type ButtonVariant = "primary" | "danger" | "neutral";

export interface DialogButton {
  id: string;
  label: string;
  variant: ButtonVariant;
}

export interface DialogSpec {
  title: string;
  message?: string;
  fields?: FormField[];
  /** In display order. The first one is what Enter does. */
  buttons: DialogButton[];
  /** Button focused on open when there are no fields. Defaults to the first. */
  focus?: string;
  hint?: string;
}

export interface DialogAnswer {
  button: string;
  values: Record<string, string>;
}

export interface OpenDialog {
  id: number;
  spec: DialogSpec;
  resolve(answer: DialogAnswer | null): void;
}

const CANCEL: DialogButton = { id: "cancel", label: "Cancel", variant: "neutral" };
const CANCEL_HINT = "Press ESC or click outside to cancel";

/** One dialog at a time; later requests wait for the current one to close. */
export class Dialogs {
  readonly current = signal<OpenDialog | null>(null);
  private readonly waiting: OpenDialog[] = [];
  private nextId = 1;

  /** Resolves with the button pressed and the field values, or null when cancelled. */
  open(spec: DialogSpec): Promise<DialogAnswer | null> {
    return new Promise((resolve) => {
      const dialog = { id: this.nextId++, spec, resolve };
      if (this.current.value) this.waiting.push(dialog);
      else this.current.value = dialog;
    });
  }

  /** Called by the dialog view. A null answer means cancel. */
  answer(answer: DialogAnswer | null): void {
    const dialog = this.current.value;
    if (!dialog) return;
    this.current.value = this.waiting.shift() ?? null;
    dialog.resolve(answer?.button === CANCEL.id ? null : answer);
  }

  async confirm(options: {
    title: string;
    message: string;
    confirmLabel: string;
    cancelLabel?: string;
    danger?: boolean;
  }): Promise<boolean> {
    const answer = await this.open({
      title: options.title,
      message: options.message,
      buttons: [
        {
          id: "confirm",
          label: options.confirmLabel,
          variant: options.danger ? "danger" : "primary",
        },
        { ...CANCEL, label: options.cancelLabel ?? CANCEL.label },
      ],
    });
    return answer !== null;
  }

  /** A choice between several actions plus Cancel. Resolves to the chosen id, or "cancel". */
  async choose<T extends string>(options: {
    title: string;
    message: string;
    choices: { id: T; label: string; variant: ButtonVariant }[];
  }): Promise<T | "cancel"> {
    const answer = await this.open({
      title: options.title,
      message: options.message,
      buttons: [...options.choices, CANCEL],
      hint: CANCEL_HINT,
    });
    return (answer?.button as T | undefined) ?? "cancel";
  }

  /** Implements EditorHost.form, and every prompt of the app. */
  async form(dialog: FormDialog): Promise<Record<string, string> | null> {
    const answer = await this.open({
      title: dialog.title,
      message: dialog.message,
      fields: dialog.fields,
      buttons: [{ id: "submit", label: dialog.submitLabel, variant: "primary" }, CANCEL],
    });
    return answer?.values ?? null;
  }

  async alert(title: string, message: string): Promise<void> {
    await this.open({ title, message, buttons: [{ id: "ok", label: "OK", variant: "primary" }] });
  }
}
