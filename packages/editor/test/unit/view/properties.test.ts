import { describe, expect, it } from "vitest";
import {
  parseValueInput,
  readProperties,
  removeProperty,
  sanitizeKey,
  setProperty,
} from "../../../src/frontmatter/properties.ts";

const block = [
  "---",
  "Title: Hello world",
  "# a comment",
  "tags:",
  "  - one",
  "  - 'two'",
  "aliases: [a, b]",
  "nested:",
  "  child: value",
  "---",
].join("\n");

describe("readProperties", () => {
  it("reads scalars, block lists, inline lists and nested keys", () => {
    expect(readProperties(block)).toEqual([
      { key: "Title", values: ["Hello world"] },
      { key: "tags", values: ["one", "two"] },
      { key: "aliases", values: ["a", "b"] },
      { key: "nested", values: ["child: value"] },
    ]);
  });

  it("returns nothing for no frontmatter", () => {
    expect(readProperties(null)).toEqual([]);
  });
});

describe("setProperty", () => {
  it("rewrites only the edited key's lines", () => {
    const next = setProperty(block, "tags", "tags", "x, y");
    expect(next).toBe(block.replace("tags:\n  - one\n  - 'two'", "tags:\n  - x\n  - y"));
  });

  it("keeps the author's key spelling when the key is unchanged", () => {
    const next = setProperty(block, "Title", "title", "Bye");
    expect(next).toContain("Title: Bye\n");
    expect(next).not.toContain("Hello world");
  });

  it("renames a key", () => {
    const next = setProperty(block, "aliases", "Other Names", "c");
    expect(next).toContain("other-names: c\n");
    expect(next).not.toContain("aliases");
  });

  it("appends a new key before the closing fence", () => {
    const next = setProperty(block, null, "status", "draft");
    expect(next).toBe(block.replace("\n---", "\n---").replace(/---$/, "status: draft\n---"));
  });

  it("updates an existing key when adding one with the same name", () => {
    const next = setProperty(block, null, "tags", "z");
    expect(readProperties(next)).toContainEqual({ key: "tags", values: ["z"] });
    expect(next?.match(/^tags:/gm)).toHaveLength(1);
  });

  it("removes the other copy when a rename collides with an existing key", () => {
    const next = setProperty(block, "aliases", "tags", "q");
    expect(readProperties(next).filter((p) => p.key === "tags")).toEqual([
      { key: "tags", values: ["q"] },
    ]);
  });

  it("creates the block when there is none, in the parser's format", () => {
    expect(setProperty(null, null, "title", "Notes")).toBe("---\ntitle: Notes\n---");
  });

  it("quotes values YAML would misread", () => {
    expect(setProperty(null, null, "time", "10:30")).toBe('---\ntime: "10:30"\n---');
    expect(setProperty(null, null, "x", "- dash")).toBe('---\nx: "- dash"\n---');
  });

  it("keeps CRLF line endings", () => {
    const crlf = "---\r\na: 1\r\nb: 2\r\n---";
    expect(setProperty(crlf, "a", "a", "3")).toBe("---\r\na: 3\r\nb: 2\r\n---");
  });

  it("does nothing for a key that sanitises to nothing", () => {
    expect(setProperty(block, null, "!!!", "v")).toBeNull();
  });
});

describe("removeProperty", () => {
  it("removes the key and its continuation lines", () => {
    const next = removeProperty(block, "tags");
    expect(next).toBe(block.replace("tags:\n  - one\n  - 'two'\n", ""));
  });

  it("removes the whole block with the last key", () => {
    expect(removeProperty("---\na: 1\n---", "a")).toBeNull();
  });
});

describe("inputs", () => {
  it("sanitises keys", () => {
    expect(sanitizeKey("  My Key! ")).toBe("my-key");
  });

  it("splits comma separated and bracketed values", () => {
    expect(parseValueInput("a, b ,c")).toEqual(["a", "b", "c"]);
    expect(parseValueInput("[x, 'y']")).toEqual(["x", "y"]);
    expect(parseValueInput("  one  ")).toEqual(["one"]);
    expect(parseValueInput(" ")).toEqual([]);
  });
});
