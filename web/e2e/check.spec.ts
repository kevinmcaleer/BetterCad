import { dropBall } from "./pages/stl";
import { expect, test, type Page } from "@playwright/test";

type View = { __bcView: { project(p: number[]): { x: number; y: number } } };

async function click(page: Page, x: number, y: number, z: number) {
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  const q = await page.evaluate((p) => (window as unknown as View).__bcView.project(p), [x, y, z]);
  await page.mouse.move(box.x + q.x, box.y + q.y, { steps: 3 });
  await page.mouse.down();
  await page.mouse.up();
}

// Check geometry (#859, #861): a sound box has nothing wrong; with its top taken off it has one hole, which the card
// lists in plain words and the view goes to. Close holes then makes it a solid again.
test("check a box, open it, find the hole and close it", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.waitForTimeout(800);

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  const card = page.getByRole("group", { name: "Check geometry options" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await click(page, 10, 0, 10);
  await expect(card.getByText("Box 1")).toBeVisible();
  await expect(card.getByText(/Nothing wrong found\. Checked 12 triangles/)).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText("Yes, 8,000 mm³")).toBeVisible();
  await card.getByRole("button", { name: "Close" }).click();
  await expect(card).toHaveCount(0);

  await page.getByRole("button", { name: /^Unstitch/ }).click();
  await expect(page.getByText("Click the faces to take off their body.").first()).toBeVisible({ timeout: 20_000 });
  await click(page, 0, 0, 20);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Took 1 face off Box 1 as a surface")).toBeVisible();
  // The lid is in the way of the open box: hide it.
  await page.getByRole("treeitem", { name: /Surface 1/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Hide/ }).first().click();

  await page.getByRole("button", { name: /^Check geometry/ }).click();
  await click(page, 10, 0, 10);
  await expect(card.getByText("No, 1 hole")).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText("No, it is open")).toBeVisible();
  await expect(card.getByText("1 kind of problem found.", { exact: false })).toBeVisible();
  const hole = card.getByRole("button", { name: /^1 hole/ });
  await hole.click();
  await expect(hole).toHaveAttribute("aria-pressed", "true");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/check-hole.png` });
  // Esc puts the check away.
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);

  // Close holes (#864) fills it, and the check then finds a solid again.
  await page.getByRole("button", { name: /^Close holes/ }).click();
  await expect(page.getByText("Click a body with holes: a surface, or an import with gaps.").first()).toBeVisible({ timeout: 20_000 });
  await click(page, 10, 0, 10);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Closed the holes of Box 1")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Close holes 1, Every hole of Box 1/ })).toBeVisible();
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  await click(page, 10, 0, 10);
  await expect(card.getByText(/Nothing wrong found\./)).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText("Yes, 8,000 mm³")).toBeVisible();

  // Taken back, the hole is there again, and the card's own Close holes button fixes it without leaving the card.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(card.getByText("No, 1 hole")).toBeVisible({ timeout: 20_000 });
  await card.getByRole("button", { name: "Close holes", exact: true }).click();
  await expect(card.getByText(/Nothing wrong found\./)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /^Close holes 1, Every hole of Box 1/ })).toBeVisible();
});

// Check geometry sits with the other print checks (#869): the Inspect tab's Print group opens the same card.
test("the Inspect tab's Print group opens Check geometry", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });

  await page.getByRole("tab", { name: "Inspect" }).click();
  const print = page.getByRole("banner").getByRole("group", { name: "Print" });
  await expect(print.getByRole("button", { name: /^Check overhangs/ })).toBeVisible();
  await print.getByRole("button", { name: /^Check geometry/ }).click();
  await expect(page.getByRole("group", { name: "Check geometry options" })).toBeVisible({ timeout: 20_000 });
});

// Meshes held as triangles (#854): a 100,000 triangle STL used to take about three minutes to become a body. Now it
// is a body in seconds, and Check geometry reads it whole.
test("a 100,000 triangle STL is a body in seconds @journey", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  const triangles = await dropBall(page);
  expect(triangles).toBe(100_800);
  await expect(page.getByRole("treeitem", { name: /ball/ })).toBeVisible({ timeout: 30_000 });

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  const card = page.getByRole("group", { name: "Check geometry options" });
  await expect(card.getByText(/Nothing wrong found\. Checked 100,800 triangles/)).toBeVisible({ timeout: 45_000 });
  await expect(card.getByText(/^Yes, 33,\d\d\d mm³/)).toBeVisible();
});

// A big download with a hole (#864, #854): found and closed on its triangles, where the solid route had to refuse it.
test("close the hole in a 90,000 triangle STL @journey", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  expect(await dropBall(page, 20, 226, 224, "ball.stl", 20)).toBe(92_064);
  await expect(page.getByRole("treeitem", { name: /ball/ })).toBeVisible({ timeout: 30_000 });

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  const card = page.getByRole("group", { name: "Check geometry options" });
  await expect(card.getByText("No, 1 hole")).toBeVisible({ timeout: 45_000 });
  await card.getByRole("button", { name: "Close holes", exact: true }).click();
  await expect(card.getByText(/Nothing wrong found\./)).toBeVisible({ timeout: 45_000 });
  await expect(card.getByText(/^Yes, 33,\d\d\d mm³/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Close holes 1, Every hole of ball/ })).toBeVisible();
});
