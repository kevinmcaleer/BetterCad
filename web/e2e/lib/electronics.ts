import { expect, type Page } from "@playwright/test";

/** The schematic's and the board's grid pitch for parts, mm. */
export const PITCH = 2.54;

/**
 * Where a point of the schematic or the board (mm, y up) is on the page. The canvas says where its drawing sits. A card
 * closing resizes the canvas and its view follows a frame or two later, so it waits until both hold still: a click
 * read in between missed the pin it meant (the LED circuit's wire never started, 2026-12-10 nightly). On a busy runner a
 * frame can take longer than the 50 ms between two reads, so two reads alike in the same frame proved nothing (the
 * wire missed again, 2026-12-27 nightly): each read waits for two frames to be drawn, and three alike in a row count.
 */
export async function onCanvas(page: Page, x: number, y: number): Promise<[number, number]> {
  const canvas = page.getByRole("img", { name: /^(Schematic|PCB)/ });
  const read = async () => {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const box = (await canvas.boundingBox())!;
    return { view: (await canvas.getAttribute("data-view"))!, box };
  };
  let at = await read();
  for (let i = 0, alike = 0; i < 40 && alike < 2; i++) {
    await page.waitForTimeout(50);
    const now = await read();
    const same = now.view === at.view && now.box.x === at.box.x && now.box.y === at.box.y && now.box.width === at.box.width;
    alike = same ? alike + 1 : 0;
    at = now;
  }
  const [scale, ox, oy] = at.view.split(" ").map(Number) as [number, number, number];
  return [at.box.x + ox + x * scale, at.box.y + oy - y * scale];
}

/** Clicks, or taps on a touch screen, a point of the drawing. */
export async function press(page: Page, x: number, y: number, touch = false) {
  const [px, py] = await onCanvas(page, x, y);
  if (touch) await page.touchscreen.tap(px, py);
  else await page.mouse.click(px, py);
}

/** The tools of the open view: on the ribbon's Electronics tab, or the compact bar over the view. */
export const tools = (page: Page) => page.getByRole("toolbar", { name: /^(Schematic|PCB|Electronics) tools$/ });

/** Picks a part by name in the open Components card and takes it onto the pointer. */
export async function pick(page: Page, part: string) {
  const card = page.getByRole("group", { name: "Components options" });
  await card.getByLabel("Find a part").fill(part);
  await card
    .getByRole("list", { name: "Parts", exact: true })
    .getByRole("button", { name: new RegExp(`^${part} \\(`) })
    .click();
  await expect(card.getByRole("img", { name: `Symbol of ${part}` })).toBeVisible();
  await card.getByRole("button", { name: "Place" }).click();
}

/** Picks a part from the Components card, places it, and lets go of it. */
export async function place(page: Page, part: string, x: number, y: number, touch = false) {
  const components = tools(page).getByRole("button", { name: /^Components/ });
  await components.click();
  await pick(page, part);
  await press(page, x, y, touch);
  await components.click();
  await expect(components).toHaveAttribute("aria-pressed", "false");
}

/** A resistor and an LED, with the resistor's top pin wired to the LED's first. */
export async function ledCircuit(page: Page, touch = false) {
  await place(page, "Resistor", -10 * PITCH, 0, touch);
  await place(page, "LED", 0, 0, touch);
  const status = page.getByRole("status", { name: "Electronics status" });
  await expect(status).toContainText("4 pins or wire ends are not connected");
  const wire = tools(page).getByRole("button", { name: /^Wire/ });
  await wire.click();
  // A click that lands before the view has taken the tool is a Select click, so wait for it.
  await expect(wire).toHaveAttribute("aria-pressed", "true");
  await press(page, -10 * PITCH, 3.81, touch);
  await press(page, -3.81, 0, touch);
  await expect(status).toContainText("2 pins or wire ends are not connected");
  await wire.click();
}
