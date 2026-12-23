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

/** A 20 mm cube as an ASCII STL: twelve triangles, wound outwards. */
function cubeStl(): string {
  const c = (i: number) => [i & 1 ? 20 : 0, i & 2 ? 20 : 0, i & 4 ? 20 : 0];
  const tris = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ].flatMap(([a, b, d, e]) => [
    [c(a!), c(b!), c(d!)],
    [c(a!), c(d!), c(e!)],
  ]);
  const tri = (t: number[][]) => `facet normal 0 0 0\n outer loop\n${t.map((v) => `  vertex ${v.join(" ")}`).join("\n")}\n endloop\nendfacet\n`;
  return `solid cube\n${tris.map(tri).join("")}endsolid cube\n`;
}

// Journey (#898, towards #454): the same person wants the outline as a sketch of their own, to change a size and
// extrude again. Trace brings it in free, with the constraints that plainly hold, as one step.
test("trace an imported mesh into a sketch as lines of your own", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  await page.evaluate(
    ({ text, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], "cube.stl"));
      const target = document.querySelector("[data-testid='view-canvas']")!;
      for (const type of ["dragenter", "dragover", "drop"])
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    },
    { text: cubeStl(), x: box.x + box.width / 2, y: box.y + box.height / 2 },
  );
  const tree = page.getByRole("tree").first();
  await expect(tree.getByRole("treeitem", { name: /cube/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 30_000 });

  await tree.getByRole("button", { name: "Show what is in Origin" }).click();
  await tree.getByText("XZ plane").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Sketch on the XZ plane" }).click();
  await expect(page.getByText("Sketching on the XZ plane. Enter finishes.")).toBeVisible();

  await page.keyboard.press("j");
  const bring = page.getByRole("group", { name: "Bring in" });
  await bring.getByRole("button", { name: "Section" }).click();
  // Trace is offered only with Section, and takes the place of As construction: a traced outline is real geometry.
  await page.getByRole("button", { name: "Trace" }).click();
  await expect(page.getByRole("button", { name: "As construction" })).toHaveCount(0);
  await expect(page.getByText("Click a body to trace the outline where the sketch plane cuts it, as lines and arcs you can change.").first()).toBeVisible();

  const mid = await at(page, [0, 0, 10]);
  await page.mouse.move(mid.x - 4, mid.y - 4, { steps: 3 });
  await page.mouse.move(mid.x, mid.y, { steps: 3 });
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.getByText(/Traced 4 lines, with \d+ constraints/)).toBeVisible({ timeout: 20_000 });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/trace.png` });

  // One undo takes the whole trace away, lines and constraints together.
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Sketching on the XZ plane. Enter finishes.")).toHaveCount(0);
});
