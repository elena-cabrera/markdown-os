/**
 * Large documents for the scaling runs, built from text so that git holds no multi-megabyte
 * files. `smallBlocks` is about `bytes` of one-line blocks, the most blocks per byte a real
 * note has; `repeated` makes the 5 MB document out of the 1 MB fixture.
 */

const kinds = [
  (n: number) => `## Heading ${n}`,
  (n: number) =>
    `Short paragraph ${n} with **bold**, a [link](https://example.com/${n}) and \`code\`.`,
  (n: number) => `- Item ${n} of a list`,
  (n: number) => `> Quote ${n}`,
  (n: number) => `Another line ${n}, plain text only.`,
  (n: number) => `1. Step ${n}`,
];

export function smallBlocks(bytes: number): string {
  const parts: string[] = [];
  let size = 0;
  for (let n = 0; size < bytes; n++) {
    const block = kinds[n % kinds.length]?.(n) ?? "";
    parts.push(block);
    size += block.length + 2;
  }
  return `${parts.join("\n\n")}\n`;
}

export function repeated(text: string, times: number): string {
  return Array.from({ length: times }, () => text).join("\n");
}
