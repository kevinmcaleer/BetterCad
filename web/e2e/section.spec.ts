import { expect, test, type Page } from "@playwright/test";
import { dropBall } from "./pages/stl";

type View = { __bcView: { project(p: number[]): { x: number; y: number } } };

/** Where a world point is on the page once the camera has stopped. */
async function at(page: Page, p: number[]) {
  const where = () => page.evaluate((q) => (window as unknown as View).__bcView.project(q), p);
  let q = await where();
  for (let i = 0; i < 40; i++) {
    await page.waitForTimeout(50);
    const r = await where();
    if (Math.abs(r.x - q.x) < 0.5 && Math.abs(r.y - q.y) < 0.5) return r;
    q = r;
  }
  return q;
}

// Journey (#898): someone has a downloaded STL and wants a real sketch of its outline to model from. They sketch on a
// plane through it, choose Project, then Section, and click the mesh: its cut comes in as a circle, not as facets.
test("section an imported mesh into a sketch as a circle", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await dropBall(page, 20, 24, 48);
  const tree = page.getByRole("tree").first();
  await expect(tree.getByRole("treeitem", { name: /ball/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 30_000 });

  await tree.getByRole("button", { name: "Show what is in Origin" }).click();
  await tree.getByText("XZ plane").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Sketch on the XZ plane" }).click();
  await expect(page.getByText("Sketching on the XZ plane. Enter finishes.")).toBeVisible();

  const tools = page.getByRole("toolbar", { name: "Sketch tools" });
  await page.keyboard.press("j");
  const bring = page.getByRole("group", { name: "Bring in" });
  await expect(bring).toBeVisible();
  await bring.getByRole("button", { name: "Section" }).click();
  await expect(bring.getByRole("button", { name: "Section" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Click a body to bring in the outline where the sketch plane cuts it.").first()).toBeVisible();

  // The ball stands on the floor, so its middle is 20 mm up.
  const mid = await at(page, [0, 0, 20]);
  await page.mouse.move(mid.x - 4, mid.y - 4, { steps: 3 });
  await page.mouse.move(mid.x, mid.y, { steps: 3 });
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.getByText("Brought in 1 circle")).toBeVisible({ timeout: 20_000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/section.png` });

  // The same click again has nothing new to bring.
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.getByText("That outline is already in the sketch")).toBeVisible();
  await expect(tools).toBeVisible();
});
