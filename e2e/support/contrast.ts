import type { Locator } from "@playwright/test";

/**
 * WCAG contrast ratio of an element's text against the first opaque background behind it,
 * as the browser computed them.
 */
export async function contrastOf(target: Locator): Promise<number> {
  const [fg, bg] = await target.evaluate((element) => {
    // Any CSS colour to sRGB through a canvas, which also resolves color-mix() results.
    const context = document.createElement("canvas").getContext("2d", {
      willReadFrequently: true,
    }) as CanvasRenderingContext2D;
    const rgba = (css: string) => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = css;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data];
    };
    let background: number[] = [255, 255, 255, 255];
    for (let node: Element | null = element; node; node = node.parentElement) {
      const color = rgba(getComputedStyle(node).backgroundColor);
      if ((color[3] ?? 0) === 255) {
        background = color;
        break;
      }
    }
    return [rgba(getComputedStyle(element).color), background];
  });
  return ratio(luminance(blend(fg as number[], bg as number[])), luminance(bg as number[]));
}

function blend(fg: number[], bg: number[]): number[] {
  const alpha = (fg[3] ?? 255) / 255;
  return [0, 1, 2].map((i) => (fg[i] ?? 0) * alpha + (bg[i] ?? 0) * (1 - alpha));
}

function luminance(rgb: number[]): number {
  const [r, g, b] = rgb.slice(0, 3).map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
