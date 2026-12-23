/**
 * The blocks, in document order, whose boxes overlap the viewport band `top`..`bottom`: a
 * binary search for the first one, then a walk until a block starts below the band. Only the
 * first `count` blocks are looked at (the rest may not be laid out yet).
 */
export function* blockRange(
  blocks: readonly Element[],
  top: number,
  bottom: number,
  count = blocks.length,
) {
  let low = 0;
  let high = count;
  while (low < high) {
    const mid = (low + high) >> 1;
    const box = blocks[mid]?.getBoundingClientRect();
    if (box && box.bottom < top) low = mid + 1;
    else high = mid;
  }
  for (let i = low; i < count; i++) {
    const block = blocks[i];
    if (!block) break;
    if (block.getBoundingClientRect().top > bottom) break;
    yield block;
  }
}
