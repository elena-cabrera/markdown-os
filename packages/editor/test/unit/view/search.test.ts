import { describe, expect, it } from "vitest";
import { findInRange, firstMatchFrom, lower } from "../../../src/find/search.ts";
import { schema } from "../../../src/schema.ts";

const { doc, paragraph } = schema.nodes;
const strong = schema.marks.strong.create();

describe("findInRange", () => {
  const d = doc.create(null, [
    paragraph.create(null, [
      schema.text("Foo "),
      schema.text("ba", [strong]),
      schema.text("r foo"),
    ]),
    paragraph.create(null, schema.text("bar")),
  ]);

  it("finds matches across marks, case-insensitively, at document positions", () => {
    const matches = findInRange(d, "o b");
    expect(matches).toHaveLength(1);
    expect(d.textBetween(matches[0]?.from ?? 0, matches[0]?.to ?? 0)).toBe("o b");
    expect(findInRange(d, "foo").map((m) => d.textBetween(m.from, m.to))).toEqual(["Foo", "foo"]);
  });

  it("never matches across blocks", () => {
    expect(findInRange(d, "foobar")).toEqual([]);
  });

  it("searches only the given range", () => {
    const second = d.child(0).nodeSize;
    expect(findInRange(d, "bar", second, d.content.size)).toEqual([
      { from: second + 1, to: second + 4 },
    ]);
  });
});

describe("lower", () => {
  it("keeps the length when lower casing changes it", () => {
    expect(lower("İx")).toHaveLength(2);
    expect(lower("ABC")).toBe("abc");
  });
});

describe("firstMatchFrom", () => {
  const matches = [
    { from: 5, to: 6 },
    { from: 10, to: 11 },
  ];
  it("picks the first match at or after a position and wraps", () => {
    expect(firstMatchFrom(matches, 0)).toBe(0);
    expect(firstMatchFrom(matches, 6)).toBe(1);
    expect(firstMatchFrom(matches, 11)).toBe(0);
  });
});
