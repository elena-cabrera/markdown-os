/** `a[aFrom, aTo)` became `b[bFrom, bTo)`. */
export type Hunk = [aFrom: number, aTo: number, bFrom: number, bTo: number];

/**
 * The shortest set of changes that turns `a` into `b` (Myers), as replaced ranges in order, or
 * null when it takes more than `max` insertions and deletions.
 */
export function diff(a: readonly string[], b: readonly string[], max: number): Hunk[] | null {
  const shift = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      const down =
        k === -d || (k !== d && (v[k - 1 + shift] as number) < (v[k + 1 + shift] as number));
      let x = down ? (v[k + 1 + shift] as number) : (v[k - 1 + shift] as number) + 1;
      let y = x - k;
      while (x < a.length && y < b.length && a[x] === b[y]) {
        x++;
        y++;
      }
      v[k + shift] = x;
      if (x >= a.length && y >= b.length) return backtrack(trace, a.length, b.length, shift);
    }
  }
  return null;
}

function backtrack(trace: Int32Array[], n: number, m: number, shift: number): Hunk[] {
  const hunks: Hunk[] = [];
  let x = n;
  let y = m;
  for (let d = trace.length - 1; d > 0; d--) {
    const v = trace[d] as Int32Array;
    const k = x - y;
    const down =
      k === -d || (k !== d && (v[k - 1 + shift] as number) < (v[k + 1 + shift] as number));
    const prevK = down ? k + 1 : k - 1;
    const prevX = v[prevK + shift] as number;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x--;
      y--;
    }
    const last = hunks[0];
    if (last && last[0] === x && last[2] === y) [last[0], last[2]] = [prevX, prevY];
    else hunks.unshift([prevX, x, prevY, y]);
    x = prevX;
    y = prevY;
  }
  return hunks;
}
