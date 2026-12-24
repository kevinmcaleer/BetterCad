import { expect, test, type Locator, type Page } from "@playwright/test";

type View = { __bcView: { project(p: number[]): { x: number; y: number }; preset(p: string): void } };

async function at(page: Page, x: number, y: number, z = 0) {
  // Wait for the camera to stop (finishing a sketch turns the view back), so the point is where it will be.
  const where = () => page.evaluate((p) => (window as unknown as View).__bcView.project(p), [x, y, z]);
  // Still for four reads in a row: under load a camera move can stall for a frame and look finished.
  let q = await where();
  let still = 0;
  for (let i = 0; i < 80 && still < 4; i++) {
    await page.waitForTimeout(50);
    const r = await where();
    still = Math.abs(r.x - q.x) < 0.5 && Math.abs(r.y - q.y) < 0.5 ? still + 1 : 0;
    q = r;
  }
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  return { x: box.x + q.x, y: box.y + q.y };
}

async function click(page: Page, x: number, y: number) {
  const p = await at(page, x, y);
  await page.mouse.move(p.x, p.y, { steps: 3 });
  await page.mouse.down();
  await page.mouse.up();
}

/** Clicks a closed sketch shape until the tool takes it (under load the first click can land before the view is ready). */
async function pickShape(page: Page, x: number, y: number, taken: Locator) {
  await expect(async () => {
    if (!(await taken.count())) await click(page, x, y);
    await expect(taken).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
}

/**
 * Starts a sketch on the ground plane at a point. Under load the click can land before the Sketch tool is ready to take
 * a plane (the model is still being drawn after an extrude), so it clicks again until the sketch opens.
 */
async function startSketch(page: Page, x: number, y: number) {
  const tools = page.getByRole("toolbar", { name: "Sketch tools" });
  await page.keyboard.press("k");
  await expect(async () => {
    if (!(await tools.count())) await click(page, x, y);
    await expect(tools).toBeVisible({ timeout: 1500 });
  }).toPass({ timeout: 15_000 });
}

test("extrude a sketched rectangle into a body", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => (window as unknown as View).__bcView.preset("top"));
  await page.waitForTimeout(1200);

  // A 30 × 20 mm rectangle on the XY plane.
  await startSketch(page, 20, 20);
  await page.waitForTimeout(800);
  await page.keyboard.press("r");
  await click(page, -10, -10);
  const far = await at(page, 10, 5);
  await page.mouse.move(far.x, far.y, { steps: 3 });
  await page.getByRole("textbox", { name: "Width" }).fill("30");
  await page.keyboard.press("Tab");
  await page.getByRole("textbox", { name: "Height" }).fill("20");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "30 mm", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Finished Sketch 1")).toBeVisible();

  // E, click inside the shape, type the distance, Enter.
  await page.keyboard.press("e");
  await expect(page.getByText("Click inside a closed sketch shape to extrude it, or a line to stand a wall on it.").first()).toBeVisible();
  const distance = page.getByRole("textbox", { name: "Distance" });
  await pickShape(page, 0, 0, distance);
  await expect(distance).toBeFocused();
  await distance.fill("12");
  await distance.press("Enter");
  await expect(page.getByText("Extruded one shape 12 mm")).toBeVisible();
  await expect(page.getByRole("toolbar", { name: "Model tools" }).getByRole("button", { name: /^Extrude/, pressed: false })).toBeVisible();

  // The body is on the timeline and in the parts list, with the kernel's exact volume.
  await expect(page.getByRole("button", { name: /Extrude 1/ }).first()).toBeVisible();
  await page.getByRole("treeitem", { name: /Body 1/ }).click();
  await expect(page.getByText("7,200 mm³")).toBeVisible({ timeout: 20_000 });

  // One undo takes the whole extrude back.
  await page.keyboard.press("Control+z");
  await expect(page.getByRole("treeitem", { name: /Body 1/ })).toHaveCount(0);
});

test("Esc cancels an extrude", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => (window as unknown as View).__bcView.preset("top"));
  await page.waitForTimeout(1200);
  await startSketch(page, 20, 20);
  await page.waitForTimeout(800);
  await page.keyboard.press("c");
  await expect(page.getByRole("button", { name: /^Circle/, pressed: true })).toBeVisible();
  await click(page, 0, 0);
  const edge = await at(page, 6, 0);
  await page.mouse.move(edge.x, edge.y, { steps: 3 });
  // The live diameter shows once the centre is down.
  await expect(page.getByRole("textbox", { name: "Diameter" })).toHaveValue(/\d/);
  await page.getByRole("textbox", { name: "Diameter" }).fill("16");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Finished Sketch 1")).toBeVisible();

  await page.keyboard.press("e");
  await pickShape(page, 0, 0, page.getByRole("group", { name: "Operation" }).getByRole("button", { name: "New body", pressed: true }));
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /Extrude 1/ })).toHaveCount(0);
  await expect(page.getByRole("treeitem", { name: /Body 1/ })).toHaveCount(0);
});

test("cut a hole right through a body with Through all", async ({ page }) => {
  // Two sketches and two extrudes: about 20 s on its own, more on a shared CI runner.
  test.slow();
  await page.goto("/");
  await page.evaluate(() => (window as unknown as View).__bcView.preset("top"));
  await page.waitForTimeout(1200);

  // A 30 × 20 mm block, 20 mm tall.
  await startSketch(page, 20, 20);
  await page.waitForTimeout(800);
  await page.keyboard.press("r");
  await click(page, -10, -10);
  const far = await at(page, 10, 5);
  await page.mouse.move(far.x, far.y, { steps: 3 });
  await page.getByRole("textbox", { name: "Width" }).fill("30");
  await page.keyboard.press("Tab");
  await page.getByRole("textbox", { name: "Height" }).fill("20");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Finished Sketch 1")).toBeVisible();
  await page.keyboard.press("e");
  const distance = page.getByRole("textbox", { name: "Distance" });
  await pickShape(page, 0, 0, distance);
  await distance.fill("20");
  await distance.press("Enter");
  await expect(page.getByText("Extruded one shape 20 mm")).toBeVisible();

  // A 6 mm circle on the ground plane under it. The view frames the new block tightly, close enough that the ray to the
  // ground at 25, 25 could cross the block's top face (the 2026-12-03 and 2026-12-09 nightlies sketched on it), so
  // zoom out first. The body is still meshing, so opening the sketch can take a while on a busy machine.
  const canvas = (await page.getByTestId("view-canvas").boundingBox())!;
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 400);
  await page.keyboard.press("k");
  await click(page, 25, 25);
  await expect(page.getByText("Sketching on the XY plane. Enter finishes.").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("toolbar", { name: "Sketch tools" })).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(800);
  await page.keyboard.press("c");
  await click(page, 0, 0);
  const edge = await at(page, 3, 0);
  await page.mouse.move(edge.x, edge.y, { steps: 3 });
  await page.getByRole("textbox", { name: "Diameter" }).fill("6");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Finished Sketch 2")).toBeVisible();

  // Cut picks the block it touches; Through all goes right up through it.
  await page.keyboard.press("e");
  const ops = page.getByRole("group", { name: "Operation" });
  await pickShape(page, 0, 0, ops.getByRole("button", { name: "New body", pressed: true }));
  await ops.getByRole("button", { name: "Cut" }).click();
  const bar = page.getByRole("group", { name: "Extrude options" });
  await expect(bar.getByRole("button", { name: /^Body 1/ })).toBeVisible();
  await bar.getByRole("button", { name: /^Distance/ }).click();
  await page.getByRole("menuitemradio", { name: "Through all" }).click();
  await expect(page.getByRole("textbox", { name: "Distance" })).toHaveCount(0);
  await bar.getByRole("button", { name: /^OK/ }).click();
  await expect(page.getByText("Cut one shape through all")).toBeVisible();

  // 30 × 20 × 20 less a 6 mm hole 20 mm long.
  await page.getByRole("treeitem", { name: /Body 1/ }).click();
  await expect(page.getByText("11,434.5 mm³")).toBeVisible({ timeout: 20_000 });
});

test("cut up to a face, then drag the arrow to set how deep", async ({ page }) => {
  // Two sketches, two extrudes and a drag: more than the usual 30 s on a busy runner, where it ran out in the second
  // sketch's start.
  test.setTimeout(90_000);
  await page.goto("/");
  await page.evaluate(() => (window as unknown as View).__bcView.preset("top"));
  await page.waitForTimeout(1200);

  // A 30 × 20 mm block, 20 mm tall.
  await startSketch(page, 20, 20);
  await page.waitForTimeout(800);
  await page.keyboard.press("r");
  await click(page, -10, -10);
  const far = await at(page, 10, 5);
  await page.mouse.move(far.x, far.y, { steps: 3 });
  await page.getByRole("textbox", { name: "Width" }).fill("30");
  await page.keyboard.press("Tab");
  await page.getByRole("textbox", { name: "Height" }).fill("20");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Finished Sketch 1")).toBeVisible();
  await page.keyboard.press("e");
  const distance = page.getByRole("textbox", { name: "Distance" });
  await pickShape(page, 0, 0, distance);
  await distance.fill("20");
  await distance.press("Enter");
  await expect(page.getByText("Extruded one shape 20 mm")).toBeVisible();

  // A 6 mm circle on the ground plane under it.
  await startSketch(page, 25, 25);
  await page.waitForTimeout(800);
  await page.keyboard.press("c");
  await click(page, 0, 0);
  const edge = await at(page, 3, 0);
  await page.mouse.move(edge.x, edge.y, { steps: 3 });
  await page.getByRole("textbox", { name: "Diameter" }).fill("6");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Finished Sketch 2")).toBeVisible();

  // Cut, To object, then a click on the block's top face: the cut goes up to it.
  await page.keyboard.press("e");
  const ops = page.getByRole("group", { name: "Operation" });
  await pickShape(page, 0, 0, ops.getByRole("button", { name: "New body", pressed: true }));
  await ops.getByRole("button", { name: "Cut" }).click();
  const bar = page.getByRole("group", { name: "Extrude options" });
  await bar.getByRole("button", { name: /^Distance/ }).click();
  await page.getByRole("menuitemradio", { name: "To object" }).click();
  await expect(bar.getByRole("status")).toHaveText("Click a face, edge or point");
  await click(page, 12, 7);
  await expect(bar.getByRole("status")).toHaveText("Up to a face, 20 mm");

  // In the corner view, drag the arrow's head from the top face halfway down: it becomes a 10 mm cut.
  await page.evaluate(() => (window as unknown as View).__bcView.preset("iso"));
  const from = await at(page, 0, 0, 20);
  const to = await at(page, 0, 0, 10);
  await page.mouse.move(from.x, from.y, { steps: 3 });
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await expect(distance).toHaveValue(/^(9\.\d|10(\.\d)?)/);
  await bar.getByRole("button", { name: /^OK/ }).click();
  await expect(page.getByText(/Cut one shape (9\.\d|10(\.\d)?) mm deep/)).toBeVisible();
});

test("start an extrude level with a face, so one sketch cuts a pocket in the top", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => (window as unknown as View).__bcView.preset("top"));
  await page.waitForTimeout(1200);

  // A 30 × 20 mm block, 20 mm tall.
  await startSketch(page, 20, 20);
  await page.waitForTimeout(800);
  await page.keyboard.press("r");
  await click(page, -10, -10);
  const far = await at(page, 10, 5);
  await page.mouse.move(far.x, far.y, { steps: 3 });
  await page.getByRole("textbox", { name: "Width" }).fill("30");
  await page.keyboard.press("Tab");
  await page.getByRole("textbox", { name: "Height" }).fill("20");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Finished Sketch 1")).toBeVisible();
  await page.keyboard.press("e");
  const distance = page.getByRole("textbox", { name: "Distance" });
  await pickShape(page, 0, 0, distance);
  await distance.fill("20");
  await distance.press("Enter");
  await expect(page.getByText("Extruded one shape 20 mm")).toBeVisible();

  // A 6 mm circle on the ground plane, under the block.
  await startSketch(page, 25, 25);
  await page.waitForTimeout(800);
  await page.keyboard.press("c");
  await click(page, 0, 0);
  const edge = await at(page, 3, 0);
  await page.mouse.move(edge.x, edge.y, { steps: 3 });
  await page.getByRole("textbox", { name: "Diameter" }).fill("6");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Finished Sketch 2")).toBeVisible();

  // Cut, starting at the block's top face, 5 mm down from there.
  await page.keyboard.press("e");
  const ops = page.getByRole("group", { name: "Operation" });
  await pickShape(page, 0, 0, ops.getByRole("button", { name: "New body", pressed: true }));
  await ops.getByRole("button", { name: "Cut" }).click();
  const bar = page.getByRole("group", { name: "Extrude options" });
  await bar.getByRole("button", { name: /^Profile plane/ }).click();
  await page.getByRole("menuitemradio", { name: "Object" }).click();
  await expect(bar.getByRole("status")).toHaveText("Click a face, edge or point to start from");
  await click(page, 12, 7);
  await expect(bar.getByRole("group", { name: "Object" }).getByRole("button", { name: /^1 face/ })).toBeVisible();
  await distance.fill("-5");
  await distance.press("Enter");
  await expect(page.getByText("Cut one shape 5 mm deep")).toBeVisible();

  // 30 × 20 × 20 less a 6 mm pocket 5 mm deep.
  await page.getByRole("treeitem", { name: /Body 1/ }).click();
  await expect(page.getByText("11,858.6 mm³")).toBeVisible({ timeout: 20_000 });
});

// Extrude from the Surface tab (#870) leaves the ends off, so the body is four walls with nothing inside.
test("extrude a sketched rectangle as a surface", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  // The tests run with the compact tool bar; this one starts from the ribbon's Surface tab.
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await page.evaluate(() => (window as unknown as View).__bcView.preset("top"));
  await page.waitForTimeout(1200);
  await startSketch(page, 20, 20);
  await page.waitForTimeout(800);
  await page.keyboard.press("r");
  await click(page, -10, -10);
  const far = await at(page, 10, 5);
  await page.mouse.move(far.x, far.y, { steps: 3 });
  await page.getByRole("textbox", { name: "Width" }).fill("30");
  await page.keyboard.press("Tab");
  await page.getByRole("textbox", { name: "Height" }).fill("20");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "30 mm", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Finished Sketch 1")).toBeVisible();

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: /^Extrude as a surface/ }).click();
  const distance = page.getByRole("textbox", { name: "Distance" });
  await pickShape(page, 0, 0, distance);
  await expect(page.getByRole("group", { name: "Make" }).getByRole("button", { name: "Surface" })).toHaveAttribute("aria-pressed", "true");
  await distance.fill("12");
  await distance.press("Enter");
  await expect(page.getByText("Extruded one shape 12 mm")).toBeVisible();
  await page.getByRole("treeitem", { name: /Body 1/ }).click();
  // No inside: the solid would hold 7,200 mm³.
  await expect(page.getByText("0 mm³", { exact: true })).toBeVisible({ timeout: 20_000 });
});

test("stand a thin wall on two sketch lines (#1061)", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => (window as unknown as View).__bcView.preset("top"));
  await page.waitForTimeout(1200);

  // An L of two lines: 20 mm along x, then 15 mm up.
  await startSketch(page, 20, 20);
  await page.waitForTimeout(800);
  // A new sketch starts with Line armed.
  await click(page, -10, 0);
  await click(page, 10, 0);
  await click(page, 10, 15);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Enter");
  // It has no closed shape, which is fine for a wall.
  await page.getByRole("button", { name: "Finish anyway" }).click();
  await expect(page.getByText("Finished Sketch 1")).toBeVisible();

  // E, click a line: there is no closed shape, so it starts a thin wall on it. Then the other line joins it.
  await page.keyboard.press("e");
  const distance = page.getByRole("textbox", { name: "Distance" });
  await pickShape(page, 0, 0, distance);
  const thin = page.getByRole("group", { name: "Thin" });
  await expect(thin.getByRole("button", { name: "Centre" })).toHaveAttribute("aria-pressed", "true");
  await click(page, 10, 8);
  await expect(page.getByText("2 selected")).toBeVisible();
  await distance.fill("12");
  await distance.press("Enter");
  await expect(page.getByText("Extruded a wall on 2 lines 12 mm")).toBeVisible();

  // A 2 mm wall centred on 35 mm of lines, 12 mm tall.
  await page.getByRole("treeitem", { name: /Body 1/ }).click();
  await expect(page.getByText("840 mm³")).toBeVisible({ timeout: 20_000 });
});
