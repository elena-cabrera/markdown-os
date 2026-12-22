import { useLayoutEffect, useRef } from "preact/hooks";
import type { DialogAnswer, Dialogs, OpenDialog } from "./dialog-store.ts";
import { type DialogFocus, dialogKeyAction } from "./keys.ts";

const VARIANT_CLASS = { primary: "btn-primary", danger: "btn-danger", neutral: "btn-neutral" };

function focusKind(element: Element | null): DialogFocus {
  if (element instanceof HTMLTextAreaElement) return "multiline-field";
  if (element instanceof HTMLInputElement) return "field";
  if (element instanceof HTMLButtonElement) {
    return element.dataset.button === "cancel" ? "cancel-button" : "button";
  }
  return "dialog";
}

function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("input, textarea, button:not(:disabled)")];
}

export function DialogHost({ dialogs }: { dialogs: Dialogs }) {
  const open = dialogs.current.value;
  if (!open) return null;
  return <DialogView key={open.id} dialog={open} onAnswer={(answer) => dialogs.answer(answer)} />;
}

function DialogView({
  dialog,
  onAnswer,
}: {
  dialog: OpenDialog;
  onAnswer: (answer: DialogAnswer | null) => void;
}) {
  const { spec } = dialog;
  const root = useRef<HTMLDivElement>(null);
  const titleId = `dialog-title-${dialog.id}`;
  const messageId = `dialog-message-${dialog.id}`;

  useLayoutEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const element = root.current;
    const field = element?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
    if (field) {
      field.focus();
      field.select();
    } else {
      const id = spec.focus ?? spec.buttons[0]?.id;
      element?.querySelector<HTMLButtonElement>(`button[data-button="${id}"]`)?.focus();
    }
    return () => {
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [spec]);

  const values = (): Record<string, string> => {
    const result: Record<string, string> = {};
    for (const field of spec.fields ?? []) {
      const input = root.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        `[name="${field.name}"]`,
      );
      result[field.name] = input?.value ?? "";
    }
    return result;
  };
  const press = (button: string) => onAnswer({ button, values: values() });

  const onKeyDown = (event: KeyboardEvent) => {
    const action = dialogKeyAction(event, focusKind(document.activeElement));
    if (!action) return;
    event.preventDefault();
    event.stopPropagation();
    if (action === "cancel") onAnswer(null);
    else if (action === "confirm") press(spec.buttons[0]?.id ?? "cancel");
    else if (root.current) {
      const items = focusables(root.current);
      const index = items.indexOf(document.activeElement as HTMLElement);
      const step = action === "next" ? 1 : -1;
      items[(index + step + items.length) % items.length]?.focus();
    }
  };

  return (
    <>
      <div class="modal-overlay" onPointerDown={() => onAnswer(null)} />
      <div
        ref={root}
        class="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={spec.message ? messageId : undefined}
        onKeyDown={onKeyDown}
      >
        <div class="modal-content">
          <h3 id={titleId} class="modal-title">
            {spec.title}
          </h3>
          {spec.message && (
            <p id={messageId} class="modal-message">
              {spec.message}
            </p>
          )}
          {spec.fields && spec.fields.length > 0 && (
            <div class="modal-fields">
              {spec.fields.map((field) => {
                const id = `dialog-${dialog.id}-${field.name}`;
                return (
                  <label key={field.name} class="modal-field" for={id}>
                    <span class="modal-field-label">{field.label}</span>
                    {field.multiline ? (
                      <textarea
                        id={id}
                        name={field.name}
                        class="modal-input modal-textarea"
                        placeholder={field.placeholder}
                        spellcheck={false}
                        value={field.value ?? ""}
                      />
                    ) : (
                      <input
                        id={id}
                        name={field.name}
                        class="modal-input"
                        type="text"
                        autocomplete="off"
                        placeholder={field.placeholder}
                        value={field.value ?? ""}
                      />
                    )}
                  </label>
                );
              })}
            </div>
          )}
          <div class="modal-actions">
            {spec.buttons.map((button) => (
              <button
                key={button.id}
                type="button"
                class={`btn ${VARIANT_CLASS[button.variant]}`}
                data-button={button.id}
                onClick={() => press(button.id)}
              >
                {button.label}
              </button>
            ))}
          </div>
          {spec.hint && <p class="modal-hint">{spec.hint}</p>}
        </div>
      </div>
    </>
  );
}
