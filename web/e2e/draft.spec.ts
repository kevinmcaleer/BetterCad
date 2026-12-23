import { expect, test } from "@playwright/test";

// Draft analysis (#903): the walls of a library box run dead along a pull straight up, so they are the faces with
// no draft; its top and bottom are square to the pull and pass.
test("draft analysis says which faces of a box have no draft @journey", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.waitForTimeout(800);

  await page.getByRole("tab", { name: "Inspect" }).click();
  await page.getByRole("button", { name: /^Draft analysis/ }).click();
  const panel = page.getByRole("group", { name: "Draft analysis options" });
  // A 20 mm cube: four walls of 400 mm² out of six faces.
  await expect(panel.getByRole("status")).toHaveText("1,600 mm² in 1 area has under 3° of draft: 67% of the surface. Those faces are tinted.", {
    timeout: 20_000,
  });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/draft.png` });
  // Pulled along X instead, the two ends pass and the other four faces fail: the same share.
  await panel.getByRole("button", { name: "X", exact: true }).click();
  await expect(panel.getByRole("status")).toContainText("1,600 mm² in 1 area");
  // Esc puts the analysis away.
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
});
