import { describe, expect, it } from "vitest";
import { tabNames } from "../../src/lib/tab-names.ts";

describe("tabNames", () => {
  it("uses the basename when it is unique", () => {
    expect([...tabNames(["a/readme.md", "notes.md"]).values()]).toEqual(["readme.md", "notes.md"]);
  });

  it("uses the shortest trailing path that tells same-named tabs apart", () => {
    const names = tabNames(["docs/api/index.md", "docs/guide/index.md", "index.md"]);
    expect(names.get("docs/api/index.md")).toBe("api/index.md");
    expect(names.get("docs/guide/index.md")).toBe("guide/index.md");
    expect(names.get("index.md")).toBe("index.md");
  });

  it("goes deeper only where needed", () => {
    const names = tabNames(["x/a/b.md", "y/a/b.md", "c/b.md"]);
    expect(names.get("c/b.md")).toBe("c/b.md");
    expect(names.get("x/a/b.md")).toBe("x/a/b.md");
    expect(names.get("y/a/b.md")).toBe("y/a/b.md");
  });
});
