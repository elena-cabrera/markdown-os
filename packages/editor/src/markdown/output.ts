/**
 * Text being written, which the inline writer reads and changes near its end: a reference for a
 * letter before a delimiter, for whitespace before a line break. Kept as a frozen head and a
 * short tail, so that such a change copies the tail and not all of the text.
 */
const TAIL = 256;

export class Output {
  private readonly head: string[] = [];
  private headLength = 0;
  private tail = "";

  get length(): number {
    return this.headLength + this.tail.length;
  }

  append(text: string): void {
    this.tail += text;
    if (this.tail.length > 2 * TAIL) {
      const cut = this.tail.length - TAIL;
      this.head.push(this.tail.slice(0, cut));
      this.headLength += cut;
      this.tail = this.tail.slice(cut);
    }
  }

  /** Replaces what lies between `from` and `to` with `text`. */
  replace(from: number, to: number, text: string): void {
    if (from < this.headLength) this.thaw(from);
    const start = from - this.headLength;
    this.tail = this.tail.slice(0, start) + text + this.tail.slice(to - this.headLength);
  }

  /** The text from `from` (up to `to`). */
  slice(from: number, to = this.length): string {
    if (from < this.headLength) this.thaw(from);
    return this.tail.slice(from - this.headLength, to - this.headLength);
  }

  /** The character (a whole surrogate pair) ending at `end`. */
  charBefore(end: number): string {
    const pair = this.slice(Math.max(0, end - 2), end);
    const last = pair.charCodeAt(pair.length - 1);
    if (Number.isNaN(last)) return "";
    const high = pair.length === 2 && last >= 0xdc00 && last <= 0xdfff ? pair.charCodeAt(0) : 0;
    return high >= 0xd800 && high <= 0xdbff ? pair : pair.slice(-1);
  }

  /** How many of the characters `chars` run up to `end`. */
  runBefore(end: number, chars: string): number {
    let i = end;
    while (i > 0 && chars.includes(this.slice(i - 1, i))) i--;
    return end - i;
  }

  /** Where the line the text ends in starts. */
  lineStart(): number {
    const inTail = this.tail.lastIndexOf("\n");
    if (inTail >= 0) return this.headLength + inTail + 1;
    let end = this.headLength;
    for (let i = this.head.length - 1; i >= 0; i--) {
      const part = this.head[i] as string;
      end -= part.length;
      const at = part.lastIndexOf("\n");
      if (at >= 0) return end + at + 1;
    }
    return 0;
  }

  toString(): string {
    return this.head.join("") + this.tail;
  }

  /** Moves the head from `from` on back into the tail, which can then be changed there. */
  private thaw(from: number): void {
    let length = this.headLength;
    let tail = this.tail;
    while (this.head.length && length > from) {
      const part = this.head.pop() as string;
      length -= part.length;
      tail = part + tail;
    }
    this.headLength = length;
    this.tail = tail;
  }
}
