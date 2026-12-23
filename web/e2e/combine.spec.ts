import { expect, test } from "@playwright/test";
import { dropBall } from "./pages/stl";
import { bodyRows } from "./pages/editor";

test("group a box with a hole cylinder, then ungroup", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Cylinder", exact: true }).click();
  await expect(page.getByText("Added a cylinder")).toBeVisible();

  // Mark the cylinder as a hole, and move it into the box.
  await page.getByRole("button", { name: "Solid" }).click();
  await expect(page.getByRole("button", { name: "Hole", pressed: true })).toBeVisible();
  const x = page.getByRole("textbox", { name: "X (mm)" });
  await x.fill("0");
  await x.press("Enter");

  // Select both and group.
  await page.getByRole("treeitem", { name: /Box 1/ }).click();
  await page.getByRole("treeitem", { name: /Cylinder 1/ }).click({ modifiers: ["Shift"] });
  await page.keyboard.press("Control+g");
  await expect(page.getByText(/Grouped 2 bodies/)).toBeVisible();
  await expect(bodyRows(page)).toHaveCount(1);
  // A 20 mm cube less a 20 mm cylinder through it: 8000 − π·10²·20.
  await expect(page.getByText("1,716.8 mm³")).toBeVisible({ timeout: 20_000 });

  await page.keyboard.press("Control+Shift+g");
  await expect(bodyRows(page)).toHaveCount(2);
});

// Combine on triangles (#892): a 100,000 triangle STL has a box cut out of it. As a solid it was too big to combine at
// all; on its triangles the cut takes a moment.
test("cut a box out of a 100,000 triangle STL @journey", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  expect(await dropBall(page)).toBe(100_800);
  await expect(page.getByRole("treeitem", { name: /ball/ })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.getByRole("treeitem", { name: /Box 1/ })).toBeVisible();

  // The box goes into the side of the ball.
  await page.getByRole("treeitem", { name: /Box 1/ }).click();
  await expect(page.getByText("8,000 mm³")).toBeVisible({ timeout: 30_000 });
  const x = page.getByRole("textbox", { name: "X (mm)" });
  await x.fill("5");
  await x.press("Enter");

  await page.getByRole("treeitem", { name: /ball/ }).click();
  await expect(page.getByText("33,504.3 mm³")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("treeitem", { name: /Box 1/ }).click({ modifiers: ["Shift"] });
  await page.keyboard.press("c");
  await page.getByRole("group", { name: "Operation" }).getByRole("button", { name: "Cut" }).click();
  await page.getByRole("group", { name: "Combine options" }).getByRole("button", { name: "Combine", exact: true }).click();
  await expect(bodyRows(page)).toHaveCount(1);
  await page.getByRole("treeitem", { name: /ball/ }).click();
  // The ball less the part of the box inside it.
  await expect(page.getByText(/30,85\d\.\d mm³/)).toBeVisible({ timeout: 30_000 });
});
