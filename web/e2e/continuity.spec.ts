import { expect, test } from "@playwright/test";

// Edge continuity (#905): every edge of a library box is a 90° kink between two flats.
test("edge continuity rates the twelve edges of a box as kinks @journey", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.waitForTimeout(800);

  await page.getByRole("tab", { name: "Inspect" }).click();
  await page.getByRole("button", { name: /^Edge continuity/ }).click();
  const panel = page.getByRole("group", { name: "Edge continuity options" });
  const status = panel.getByRole("status");
  await expect(status).toHaveText("12 edges where faces meet at a kink, the sharpest at 90°.", { timeout: 20_000 });
  await page.waitForTimeout(300);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/continuity.png` });
  // No limit can call a right angle smooth, but the largest allowed leaves it a kink still.
  const limit = panel.getByRole("textbox", { name: /Kink over/ });
  await limit.fill("30");
  await limit.press("Enter");
  await expect(status).toHaveText("12 edges where faces meet at a kink, the sharpest at 90°.");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
});
