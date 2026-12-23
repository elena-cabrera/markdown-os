import { describe, expect, it } from "vitest";
import { type DialogKey, dialogKeyAction } from "../../src/dialogs/keys.ts";

const key = (name: string, extra: Partial<DialogKey> = {}): DialogKey => ({
  key: name,
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  ...extra,
});

describe("dialogKeyAction", () => {
  it("confirms on Enter in a field or on the dialog itself", () => {
    expect(dialogKeyAction(key("Enter"), "field")).toBe("confirm");
    expect(dialogKeyAction(key("Enter"), "dialog")).toBe("confirm");
  });

  it("lets Enter activate a focused button, Cancel included", () => {
    expect(dialogKeyAction(key("Enter"), "cancel-button")).toBeNull();
    expect(dialogKeyAction(key("Enter"), "button")).toBeNull();
  });

  it("keeps Enter as a newline in a multiline field; Ctrl or Cmd+Enter confirms", () => {
    expect(dialogKeyAction(key("Enter"), "multiline-field")).toBeNull();
    expect(dialogKeyAction(key("Enter", { ctrlKey: true }), "multiline-field")).toBe("confirm");
    expect(dialogKeyAction(key("Enter", { metaKey: true }), "multiline-field")).toBe("confirm");
  });

  it("cancels on Escape from anywhere", () => {
    for (const focus of [
      "field",
      "multiline-field",
      "button",
      "cancel-button",
      "dialog",
    ] as const) {
      expect(dialogKeyAction(key("Escape"), focus)).toBe("cancel");
    }
  });

  it("traps Tab and Shift+Tab", () => {
    expect(dialogKeyAction(key("Tab"), "field")).toBe("next");
    expect(dialogKeyAction(key("Tab", { shiftKey: true }), "button")).toBe("previous");
  });

  it("ignores Enter while an IME composition is open", () => {
    expect(dialogKeyAction(key("Enter", { isComposing: true }), "field")).toBeNull();
  });
});
