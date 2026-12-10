import type { Locator, Page } from "@playwright/test";

/**
 * Where a size's or a note's text is, as the page lays it out and hit-tests it. In WebKit, Playwright measures SVG text
 * from its glyph quads, which land tens of pixels away from where WebKit draws it (a size's text measured 40 px above the
 * view it sits under), so its boundingBox() and its clicks on the text miss; the page's own getBoundingClientRect() is
 * right in every browser.
 */
export async function textBox(item: Locator) {
  return item.locator("text").evaluate((e) => {
    const r = e.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  });
}

/** Clicks the middle of a size's or a note's text, as a person would (see textBox). */
export async function clickText(page: Page, item: Locator, options?: { button?: "right"; double?: boolean }) {
  const b = await textBox(item);
  const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
  if (options?.double) await page.mouse.dblclick(x, y);
  else await page.mouse.click(x, y, { button: options?.button ?? "left" });
}
