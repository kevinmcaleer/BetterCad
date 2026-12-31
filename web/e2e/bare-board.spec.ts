import { expect, test } from "@playwright/test";
import { ledCircuit, tools } from "./lib/electronics";

// The ribbon, as electronics.spec.ts turns it on: the workspace tabs sit on the top bar.
test.use({ viewport: { width: 1440, height: 900 } });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
});

/** The bare board (#1083, epic #1093): the board's components hidden in 3D, and brought back. */
test("hide the board's components in 3D to see the bare board, then show them again", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("group", { name: "View cube" }).waitFor();
  await page.getByRole("tab", { name: "Electronics" }).click();
  await page
    .getByRole("tablist", { name: "Electronics views" })
    .getByRole("tab", { name: /^Schematic/ })
    .click();
  await ledCircuit(page);
  await tools(page)
    .getByRole("button", { name: /^Push to PCB/ })
    .click();
  await page.getByRole("group", { name: "Push to PCB options" }).getByRole("button", { name: "Make the board" }).click();
  await expect(page.getByRole("img", { name: /^PCB: 2 parts/ })).toBeVisible();
  await page.keyboard.press("3");
  const eye = (name: string) => page.getByRole("button", { name, exact: true }).first();
  await expect(eye("Hide R1")).toBeVisible();

  const toggle = async () => {
    await page.getByRole("group", { name: "View cube" }).click({ button: "right" });
    return page.getByRole("menuitemcheckbox", { name: "Show the board's components" });
  };
  let item = await toggle();
  await expect(item).toBeChecked();
  await item.click();
  // Each part's eye is off; the board's own stays on.
  for (const name of ["R1", "D1"]) await expect(eye(`Show ${name}`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Show Board", exact: true })).toHaveCount(0);
  item = await toggle();
  await expect(item).not.toBeChecked();
  await item.click();
  for (const name of ["R1", "D1"]) await expect(eye(`Hide ${name}`)).toBeVisible();

  // One undo each way.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(eye("Show R1")).toBeVisible();
});
