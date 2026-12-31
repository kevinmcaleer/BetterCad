import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const axe = async (page: import("@playwright/test").Page) => {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
};

/** The Pieces stage (#1081, epic #1093): a robot's circuit built from pieces that give and get. */
// The ribbon, as electronics.spec.ts turns it on: the workspace tabs sit on the top bar.
test.use({ viewport: { width: 1440, height: 900 } });
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
});

for (const theme of ["light", "dark", "holoroom"] as const) {
  test(`build a robot's circuit from pieces, in ${theme}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript((t) => localStorage.setItem("bettercad.theme", t), theme);
    await page.goto("/");
    await page.getByRole("group", { name: "View cube" }).waitFor();
    await page.getByRole("tab", { name: "Electronics" }).click();
    const pieces = page.getByRole("region", { name: "Pieces" });
    const tab = page.getByRole("tab", { name: "Pieces" });
    // The workspace is its own chunk, and its keys work once it has loaded.
    await expect(async () => {
      await page.keyboard.press("0");
      await expect(tab).toHaveAttribute("aria-selected", "true", { timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    await expect(pieces).toBeVisible({ timeout: 20_000 });

    await pieces.getByRole("button", { name: "Add a Raspberry Pi Pico 2" }).click({ timeout: 20_000 });
    await expect(pieces.getByRole("article", { name: "Raspberry Pi Pico 2" })).toBeVisible();
    await pieces.getByRole("button", { name: /^Two DC motors \(DRV8833\)/ }).click();
    const motors = pieces.getByRole("article", { name: "Two DC motors (DRV8833)" });
    await expect(motors.getByText("Not joined")).toBeVisible();
    await expect(pieces.getByText("Two DC motors (DRV8833) needs VM joined (2.7 to 10.8 V, 2.4 A).")).toBeVisible();
    await axe(page);

    // The motors ask for 2.4 A, so a supply that gives it is offered; then they join to it.
    await pieces.getByRole("button", { name: "Add USB-C power in" }).click();
    await pieces.getByRole("button", { name: "Join to USB-C power in" }).click();
    await expect(motors.getByText("Not joined")).toBeHidden();
    await expect(pieces.getByText(/2\.4 A asked of 3 A/)).toBeVisible();
    await axe(page);

    // The same circuit is a real schematic underneath.
    await page.keyboard.press("1");
    await expect(page.getByRole("img", { name: /^Schematic, Sheet 1: \d+ parts/ })).toBeVisible();
    await expect(pieces).toBeHidden();
  });
}

test("Jigsaw's front door opens on the Pieces stage, and Open in BetterCad brings every workspace back (#1085)", async ({ page }) => {
  await page.goto("/#/jigsaw");
  await expect(page.getByRole("region", { name: "Pieces" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Jigsaw", { exact: true })).toBeVisible();
  await expect(page).toHaveTitle(/ · Jigsaw$/);
  // The four stages and Order the board sit on the top row (#1085), and stay there on the 3D stage.
  const stages = page.getByRole("tablist", { name: "Stages" });
  await expect(stages.getByRole("tab")).toHaveText(["Pieces", "Schematic", "PCB", "3D"]);
  await expect(page.getByRole("tablist", { name: "Electronics views" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Order the board" })).toBeDisabled();
  await axe(page);
  await stages.getByRole("tab", { name: "3D" }).click();
  await expect(stages.getByRole("tab", { name: "3D" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("toolbar", { name: "Model tools" })).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: /Welcome/ })).toHaveCount(0);
  await stages.getByRole("tab", { name: "Pieces" }).click();
  await expect(page.getByRole("region", { name: "Pieces" })).toBeVisible();
  await page.getByRole("button", { name: "Open in BetterCad" }).click();
  await expect(page.getByRole("tab", { name: "Model" })).toBeVisible();
  await expect(page.getByText("BetterCad", { exact: true })).toBeVisible();
});
