import { expect, it } from "vitest";
import { isReloadKey } from "../../../src/platform/desktop/reload-keys.ts";

const key = (name: string, ctrlKey = false, altKey = false) => ({ key: name, ctrlKey, altKey });

it("recognises the browser's reload keys and nothing else", () => {
  for (const event of [key("F5"), key("F5", true), key("r", true), key("R", true)])
    expect(isReloadKey(event), JSON.stringify(event)).toBe(true);
  // Ctrl+Alt is AltGr on Windows keyboards: it types a character.
  for (const event of [key("r"), key("R"), key("r", true, true), key("F6"), key("s", true)])
    expect(isReloadKey(event), JSON.stringify(event)).toBe(false);
});
