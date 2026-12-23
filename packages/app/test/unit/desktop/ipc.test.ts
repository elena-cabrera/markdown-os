import { describe, expect, it } from "vitest";
import { frame, toPlatformError, unframeDoc } from "../../../src/platform/desktop/ipc.ts";
import { PlatformError } from "../../../src/platform/types.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("desktop IPC bodies", () => {
  it("frames fields with NUL terminators and keeps the content's bytes", () => {
    const body = frame(["notes/a.md", "rev-1"], "\uFEFFtitle\r\n\0end");
    expect([...body]).toEqual([...bytes("notes/a.md\0rev-1\0\uFEFFtitle\r\n\0end")]);
  });

  it("frames binary content as is", () => {
    const image = new Uint8Array([0x89, 0x50, 0x00, 0xff]);
    expect([...frame(["a.md", "pic.png"], image)]).toEqual([...bytes("a.md\0pic.png\0"), ...image]);
  });

  it("reads a document with its BOM and line endings intact", () => {
    const doc = unframeDoc("a.md", bytes("abc123\n\uFEFF# Hi\r\n\r\nText\n").buffer);
    expect(doc).toEqual({ path: "a.md", revision: "abc123", text: "\uFEFF# Hi\r\n\r\nText\n" });
  });

  it("rejects a body without a revision line", () => {
    expect(() => unframeDoc("a.md", bytes("no newline").buffer)).toThrow(PlatformError);
  });

  it("maps the shell's errors to PlatformError codes", () => {
    const conflict = toPlatformError({ code: "conflict", message: "Changed on disk." });
    expect(conflict).toBeInstanceOf(PlatformError);
    expect([conflict.code, conflict.message]).toEqual(["conflict", "Changed on disk."]);
    expect(toPlatformError({ code: "weird", message: "x" }).code).toBe("io");
    expect(toPlatformError("command not allowed").message).toBe("command not allowed");
  });
});
