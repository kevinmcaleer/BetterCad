import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

/** The welcome card: the other specs start with it turned off (bettercad.welcome.off). */
test.use({
  storageState: {
    cookies: [],
    origins: [
      {
        origin: "http://127.0.0.1:4173",
        localStorage: [
          { name: "bettercad.tourDone", value: "1" },
          { name: "bettercad.tips.hidden", value: "1" },
          { name: "bettercad.toolbar", value: "compact" },
        ],
      },
    ],
  },
});

const welcome = (page: Page) => page.getByRole("dialog", { name: /^Welcome/ });

test("the welcome card greets you on an empty model, in place of the alpha notice and the start card", async ({ page }) => {
  await page.goto("/");
  const card = welcome(page);
  await expect(card).toHaveAccessibleName("Welcome to BetterCad");
  await expect(card.getByRole("button", { name: "Add a shape" })).toBeVisible();
  await expect(card.getByRole("button", { name: /Make your first part/ })).toBeVisible();
  await expect(card.getByRole("button", { name: "Open the bracket sample" })).toBeVisible();
  await expect(card.getByRole("region", { name: "What's new" }).getByRole("listitem").first()).toBeVisible();
  await expect(card.getByText("BetterCad is in alpha", { exact: false })).toBeVisible();
  // One card, not four: the start card, the alpha notice and the tour stay away.
  await expect(page.getByRole("heading", { name: "Start with a shape, a sketch, or open a file" })).toHaveCount(0);
  await expect(page.getByText("Got it")).toHaveCount(0);

  // Esc closes it, and it stays closed.
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);
  await page.waitForTimeout(600);
  await expect(card).toHaveCount(0);

  // Help → Welcome brings it back.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("combobox", { name: "Command" })).toBeFocused();
  await page.keyboard.type("Welcome");
  await page.getByRole("option", { name: /Welcome/ }).click();
  await expect(card).toBeVisible();
});

test("a sample from the welcome card opens and the card goes", async ({ page }) => {
  await page.goto("/");
  await welcome(page).getByRole("button", { name: "Open the bracket sample" }).click();
  await expect(welcome(page)).toHaveCount(0);
  await expect(page.getByText("No steps yet")).toHaveCount(0, { timeout: 20_000 });
});

test("unticking Show when BetterCad opens brings back the plain start card next time", async ({ page }) => {
  await page.goto("/");
  const card = welcome(page);
  await card.getByRole("checkbox", { name: "Show when BetterCad opens" }).uncheck();
  await card.getByRole("button", { name: "Close (Esc)" }).click();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Start with a shape, a sketch, or open a file" })).toBeVisible();
  await expect(card).toHaveCount(0);
});

for (const theme of ["light", "dark", "holoroom"] as const) {
  test(`the welcome card has no axe violations in ${theme}`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("bettercad.theme", t), theme);
    await page.goto("/");
    await expect(welcome(page)).toBeVisible();
    const results = await new AxeBuilder({ page }).include(".bc-welcome").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  });
}
