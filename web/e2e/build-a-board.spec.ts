import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { tools } from "./lib/electronics";

/** Build a board (#944): the guided path from a few questions to the Order card. */
test.describe("Build a board, the guided path", () => {
  // The ribbon, as ribbon.spec.ts turns it on: the Electronics tab holds the open view's tools.
  test.use({ viewport: { width: 1440, height: 900 } });
  // Room for the page to be made as well as for the test: on a busy runner the 30 s default ran out in the hook
  // below, before a test's own limit applied, and the run ended with "Failed to find browser context".
  test.describe.configure({ timeout: 90_000 });
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  });

  test("answers become a circuit, then a board ready to lay out", async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto("/");
    await page.getByRole("group", { name: "View cube" }).getByRole("button", { name: "Fit", exact: true }).waitFor();
    await page.getByRole("tab", { name: "Electronics" }).click();
    await page
      .getByRole("tablist", { name: "Electronics views" })
      .getByRole("tab", { name: /^Schematic/ })
      .click();

    // The empty schematic offers the path first.
    await page.getByRole("button", { name: "Build a board step by step" }).click();
    const bar = page.getByRole("navigation", { name: "Build a board" });
    await expect(bar.getByRole("button", { name: /What you are making/ })).toHaveAttribute("aria-current", "step");
    await expect(page.getByText("Start with a part.")).toBeHidden();
    // Only the few tools the step needs.
    await expect(tools(page).getByRole("button", { name: /^Components/ })).toBeVisible();
    await expect(tools(page).getByRole("button", { name: /^Wire/ })).toBeHidden();

    const asks = page.getByRole("group", { name: "What are you making? options" });
    await expect(asks).toBeVisible();
    const found = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(found.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    await asks.getByLabel("Power").selectOption("lipo");
    // The parts list: start from a ready one, add to it and say how many.
    await asks.getByRole("button", { name: "Two-wheel robot" }).click();
    await asks.getByLabel("Add a part").selectOption("qwiic");
    await asks.getByLabel("How many: Distance sensors").selectOption("2");
    await expect(asks.getByRole("list", { name: "Parts on the board" }).getByRole("listitem")).toHaveCount(3);
    await expect(asks).toContainText("Uses 10 of the Pico's 26 pins.");
    await asks.getByRole("button", { name: /Pick my circuits/ }).click();

    const circuit = page.getByRole("group", { name: "Your circuit options" });
    await expect(circuit).toBeVisible({ timeout: 30_000 });
    await expect(circuit.getByRole("list", { name: "Circuits" }).getByRole("listitem")).toHaveCount(10);
    await expect(page.getByRole("img", { name: /^Schematic, Sheet 1: \d\d parts/ })).toBeVisible();
    await expect(circuit.getByText("The rules check found nothing wrong.")).toBeVisible({ timeout: 20_000 });

    await circuit.getByRole("button", { name: /Looks right, make the board/ }).click();
    const shape = page.getByRole("group", { name: "Board shape options" });
    await expect(shape).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("img", { name: /^PCB: \d\d parts/ })).toBeVisible();
    await expect(shape.getByLabel("Mounting holes")).toBeChecked();
    await shape.getByRole("button", { name: /Use this board/ }).click();

    // Laying out, checking and ordering use the cards those jobs already have.
    await expect(bar.getByRole("button", { name: /Lay it out/ })).toHaveAttribute("aria-current", "step");
    await expect(page.getByRole("group", { name: "Autoroute options" }).getByRole("button", { name: "Lay it out" })).toBeVisible();
    await bar.getByRole("button", { name: "Next" }).click();
    await expect(page.getByRole("group", { name: "Board check options" })).toBeVisible({ timeout: 20_000 });
    await bar.getByRole("button", { name: "Next" }).click();
    await expect(page.getByRole("dialog", { name: /Order the board/ }).or(page.getByRole("group", { name: /Order the board/ }))).toBeVisible({
      timeout: 20_000,
    });
    await page.keyboard.press("Escape");
    await bar.getByRole("button", { name: "Leave" }).click();
    await expect(bar).toBeHidden();
    await expect(tools(page).getByRole("button", { name: "Build a board" })).toHaveAttribute("aria-pressed", "false");
  });

  test("the welcome card starts it", async ({ page }) => {
    test.setTimeout(60_000);
    await page.addInitScript(() => localStorage.removeItem("bettercad.welcome.off"));
    await page.goto("/");
    // Each wait has its own limit, so a slow start says which step it stopped at, not only that the test ran out of
    // time (it once did on main, with nothing to say where; here it takes about 3 s, and as long under load).
    await page.getByRole("group", { name: "View cube" }).getByRole("button", { name: "Fit", exact: true }).waitFor({ timeout: 20_000 });
    const start = page.getByRole("dialog", { name: /Welcome/ }).getByRole("button", { name: "Build a circuit board" });
    await expect(start, "the welcome card offers Build a circuit board").toBeVisible({ timeout: 15_000 });
    await start.click({ timeout: 10_000 });
    await expect(page.getByRole("navigation", { name: "Build a board" }), "the path's step bar shows").toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("group", { name: "What are you making? options" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Schematic" })).toHaveAttribute("aria-selected", "true");
  });
});
