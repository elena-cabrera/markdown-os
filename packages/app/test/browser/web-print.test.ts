import { expect, it, vi } from "vitest";
import { WebPlatform } from "../../src/platform/web.ts";

it("web PDF export never reports a PDF as saved: the print dialog does not say", async () => {
  const print = vi.spyOn(window, "print").mockImplementation(() => {
    expect(document.title).toBe("notes");
  });
  const title = document.title;
  try {
    expect(await new WebPlatform(indexedDB).exportPdf("notes.pdf")).toBe(false);
    expect(print).toHaveBeenCalledOnce();
  } finally {
    print.mockRestore();
  }
  expect(document.title).toBe(title);
});
