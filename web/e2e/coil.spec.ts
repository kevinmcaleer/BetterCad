import { expect, test, type Page } from "@playwright/test";
import { bodyRows } from "./pages/editor";

type View = { __bcView: { project(p: number[]): { x: number; y: number } } };

async function clickAt(page: Page, x: number, y: number, z: number) {
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  const q = await page.evaluate((p) => (window as unknown as View).__bcView.project(p), [x, y, z]);
  await page.mouse.move(box.x + q.x, box.y + q.y, { steps: 3 });
  await page.mouse.down();
  await page.mouse.up();
}

/** Coil (#1073): click the ground for a spring, change its sizes, and keep it. */
test("make a spring on the ground and change its turns", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.getByRole("toolbar", { name: "Model tools" }).getByRole("button", { name: "Coil", exact: true }).click();
  await expect(page.getByText("Click a flat face or the ground where the coil's centre goes.").first()).toBeVisible();
  await clickAt(page, 10, 10, 0);
  await expect(bodyRows(page)).toHaveCount(1);

  // 20 mm across, 3 turns over 15 mm, a 2 mm wire: Fusion's sample spring, 592.2 mm³.
  for (const [label, value] of [
    ["Diameter (mm)", "20"],
    ["Turns", "3"],
    ["Height (mm)", "15"],
  ] as const) {
    const field = page.getByRole("textbox", { name: label, exact: true });
    await field.fill(value);
    await field.press("Tab");
  }
  await expect(page.getByText("Turns 5 mm apart")).toBeVisible();
  await page.getByRole("textbox", { name: "Turns", exact: true }).press("Enter");
  await expect(page.getByText("Made a coil of 3 turns, 20 mm across")).toBeVisible();
  await page.getByRole("treeitem", { name: /Body 1/ }).click();
  await expect(page.getByText(/59[12]\.\d mm³/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /Coil 1/ })).toBeVisible();
});
