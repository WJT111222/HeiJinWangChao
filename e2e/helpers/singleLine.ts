import { expect, type Locator } from '@playwright/test';

// Compare rendered text fragments, including nested units drawn at a different size.
export async function expectSingleLineText(locator: Locator, container: string) {
  const results = await locator.evaluateAll((nodes, selector) => nodes.map(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const rects = Array.from(range.getClientRects()).filter(rect => rect.width > 0);
    const bounds = element.closest(selector)!.getBoundingClientRect();
    return {
      text: element.textContent,
      fits: rects.length > 0 && rects.every(rect => rect.left >= bounds.left - 1 && rect.right <= bounds.right + 1)
        && Math.max(...rects.map(rect => rect.top)) < Math.min(...rects.map(rect => rect.bottom)),
    };
  }), container);
  expect(results.length).toBeGreaterThan(0);
  expect(results.filter(result => !result.fits)).toEqual([]);
}
