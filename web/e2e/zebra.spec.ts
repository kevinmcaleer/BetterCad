import { expect, test } from "@playwright/test";

/** How many of the view's pixels are dark and how many light, sampled across its middle. */
async function tones(page: import("@playwright/test").Page): Promise<{ dark: number; light: number }> {
  const shot = await page.screenshot({ clip: { x: 500, y: 300, width: 400, height: 300 } });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let dark = 0;
    let light = 0;
    for (let i = 0; i < d.length; i += 4) {
      const l = (d[i]! + d[i + 1]! + d[i + 2]!) / 3;
      if (l < 70) dark++;
      else if (l > 170) light++;
    }
    return { dark, light };
  }, shot.toString("base64"));
}

// Zebra stripes (#901): a ball from the library is drawn in light and dark bands while the tool is open, and as it was
// once the tool is put away. Nothing is rebuilt and no step is added.
test("zebra stripes band a ball and come off again @journey", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Sphere", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.waitForTimeout(800);
  const before = await tones(page);

  await page.getByRole("tab", { name: "Inspect" }).click();
  await page.getByRole("button", { name: /^Zebra stripes/ }).click();
  const panel = page.getByRole("group", { name: "Zebra stripes options" });
  await expect(panel.getByRole("status")).toContainText("Turn the view and watch the stripes slide.", { timeout: 20_000 });
  await page.waitForTimeout(400);
  const striped = await tones(page);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/zebra.png` });
  // The ball now shows a good share of dark bands it did not have before.
  expect(striped.dark).toBeGreaterThan(before.dark + 4000);
  expect(striped.light).toBeGreaterThan(4000);

  // Wider stripes, fixed to the model: still banded.
  await panel.getByRole("button", { name: "Fixed", exact: true }).click();
  await expect(panel.getByRole("status")).toContainText("The stripes are fixed to the model.");
  await page.waitForTimeout(300);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/zebra-fixed.png` });
  expect((await tones(page)).dark).toBeGreaterThan(before.dark + 4000);

  // Esc puts the stripes away and the ball is drawn as it was.
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.waitForTimeout(400);
  expect((await tones(page)).dark).toBeLessThan(before.dark + 500);
});
