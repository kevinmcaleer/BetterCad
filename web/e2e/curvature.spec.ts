import { expect, test } from "@playwright/test";

// Curvature map (#902): a library sphere curves the same everywhere, so the map reads its radius back; set the limit
// above that radius and the whole ball is marked.
test("the curvature map reads a ball's radius and marks it when the limit is raised @journey", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Sphere", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.waitForTimeout(800);

  await page.getByRole("tab", { name: "Inspect" }).click();
  await page.getByRole("button", { name: /^Curvature map/ }).click();
  const panel = page.getByRole("group", { name: "Curvature map options" });
  const status = panel.getByRole("status");
  // The library sphere is 10 mm in radius.
  await expect(status).toHaveText("Nothing curves tighter than 2 mm. The tightest curve is about 10 mm in radius.", { timeout: 20_000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/curvature.png` });
  const radius = panel.getByRole("textbox", { name: /Tighter than/ });
  await radius.fill("50");
  await radius.press("Enter");
  await expect(status).toContainText("in 1 area curves tighter than 50 mm: 100% of the surface.");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/curvature-marked.png` });
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
});
