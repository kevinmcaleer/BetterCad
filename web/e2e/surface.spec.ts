import { expect, test, type Page } from "@playwright/test";

type View = { __bcView: { project(p: number[]): { x: number; y: number } } };

async function click(page: Page, x: number, y: number, z: number) {
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  const q = await page.evaluate((p) => (window as unknown as View).__bcView.project(p), [x, y, z]);
  await page.mouse.move(box.x + q.x, box.y + q.y, { steps: 3 });
  await page.mouse.down();
  await page.mouse.up();
}

// The Surface tab (#842): a face of a box lifted off as a surface, then thickened into a solid lid.
test("offset a box's top as a surface, then thicken it", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  // The tests run with the compact tool bar; this one is about the ribbon's tab.
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.waitForTimeout(800);

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: /^Offset surface/ }).click();
  await expect(page.getByText("Click the faces to copy as a surface.").first()).toBeVisible({ timeout: 20_000 });
  await click(page, 0, 0, 20);
  await expect(page.getByText(/1 face on Box 1\./)).toBeVisible();
  const d = page.getByRole("textbox", { name: "Distance" });
  await d.fill("3");
  await d.press("Enter");
  await expect(page.getByText("Made a surface 3 mm outside 1 face of Box 1")).toBeVisible();
  await expect(page.getByRole("treeitem", { name: /Surface 1/ })).toBeVisible();

  await page.getByRole("button", { name: /^Thicken/ }).click();
  // A solid is turned away with the reason.
  await click(page, 0, 0, 10);
  await expect(page.getByText("Box 1 is solid already. Click a surface to thicken")).toBeVisible();
  await click(page, 0, 0, 23);
  await expect(page.getByRole("group", { name: "Side" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Thickened Surface 1 to 2 mm")).toBeVisible();
  await page.getByRole("treeitem", { name: /Surface 1/ }).click();
  // 20 × 20 × 2.
  await expect(page.getByText("800 mm³")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /^Thicken 1, 2 mm outwards, Surface 1/ })).toBeVisible();
});

// Open a box, close it again with a patch, and stitch it back into a solid (#871, #880).
test("unstitch a box's top, patch the gap and stitch it solid", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.waitForTimeout(800);

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: /^Unstitch/ }).click();
  await expect(page.getByText("Click the faces to take off their body.").first()).toBeVisible({ timeout: 20_000 });
  await click(page, 0, 0, 20);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Took 1 face off Box 1 as a surface")).toBeVisible();
  // The lid is in the way of the gap: delete it.
  await page.getByRole("treeitem", { name: /Surface 1/ }).click();
  await page.keyboard.press("Delete");
  await expect(page.getByRole("treeitem", { name: /Surface 1/ })).toHaveCount(0);

  await page.getByRole("button", { name: /^Patch/ }).click();
  await click(page, 10, 0, 20);
  await expect(page.getByText(/Enter fills the gap in Box 1/).first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Patched a gap in Box 1. Stitch joins the patch to it")).toBeVisible();

  await page.getByRole("button", { name: /^Stitch/ }).click();
  await click(page, 10, 0, 10);
  await click(page, 0, 0, 20);
  await expect(page.getByText("2 selected")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^Stitched 1 surface to Box 1/)).toBeVisible();
  await page.getByRole("treeitem", { name: /Box 1/ }).click();
  await expect(page.getByText("8,000 mm³")).toBeVisible({ timeout: 20_000 });
});
