import { describe, expect, it } from "vitest";
import { imageUrl } from "../../../src/platform/desktop/images.ts";

describe("desktop image URLs", () => {
  it("serves workspace images from the mdimg scheme in the form each webview accepts", () => {
    expect(imageUrl("macos", "notes/a b.md", "img/x 1.png")).toBe(
      "mdimg://localhost/?doc=notes%2Fa+b.md&src=img%2Fx+1.png",
    );
    expect(imageUrl("windows", "a.md", "x.png")).toBe("http://mdimg.localhost/?doc=a.md&src=x.png");
  });

  it("leaves web and data images alone and drops other schemes", () => {
    expect(imageUrl("macos", "a.md", "https://example.com/x.png")).toBe(
      "https://example.com/x.png",
    );
    expect(imageUrl("macos", "a.md", "data:image/png;base64,AA==")).toBe(
      "data:image/png;base64,AA==",
    );
    expect(imageUrl("macos", "a.md", "file:///etc/passwd")).toBe("");
  });
});
