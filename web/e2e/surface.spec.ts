import { expect, test, type Page } from "@playwright/test";
import { Editor } from "./pages/editor";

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
  // The hint shows as soon as the tool is chosen; the tool itself loads a moment later, and a click before its panel
  // is up picks nothing. So wait for the panel, then for the pick to show in it.
  const unstitch = page.getByRole("group", { name: "Unstitch options" });
  await expect(unstitch).toBeVisible({ timeout: 20_000 });
  await click(page, 0, 0, 20);
  await expect(unstitch.getByText("1 selected", { exact: true })).toBeVisible();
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

// Two surfaces off a box, each carried on past an edge until they cross, then one trimmed along the other (#877, #879).
test("extend two surfaces until they cross, then trim one along the other", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.waitForTimeout(800);
  await page.getByRole("tab", { name: "Surface" }).click();

  // Surface 1 floats 3 mm over the top; Surface 2 stands 1 mm off the side.
  for (const [at, by] of [
    [[0, 0, 20], "3"],
    [[10, 0, 10], "1"],
  ] as const) {
    await page.getByRole("button", { name: "Offset surface", exact: true }).click();
    await expect(page.getByText("Click the faces to copy as a surface.").first()).toBeVisible({ timeout: 20_000 });
    await click(page, at[0], at[1], at[2]);
    const d = page.getByRole("textbox", { name: "Distance" });
    await d.fill(by);
    await d.press("Enter");
    await expect(page.getByText(/^Made a surface/)).toBeVisible();
  }

  // A solid is turned away; then Surface 1 grows 2 mm past the side, and Surface 2 grows 6 mm up through it.
  await page.getByRole("button", { name: "Extend", exact: true }).click();
  await expect(page.getByText("Click an open edge of a surface to extend.").first()).toBeVisible({ timeout: 20_000 });
  await click(page, 10, -10, 10);
  await expect(page.getByText("Box 1 is a solid. Extend grows surfaces: use Push/pull for solids")).toBeVisible();
  await click(page, 10, 0, 23);
  await expect(page.getByText("1 selected", { exact: true })).toBeVisible();
  let d = page.getByRole("textbox", { name: "Distance" });
  await d.fill("2");
  await d.press("Enter");
  await expect(page.getByText("Extended Surface 1 by 2 mm")).toBeVisible();
  await page.getByRole("button", { name: "Extend", exact: true }).click();
  await click(page, 11, 0, 20);
  await expect(page.getByText("1 selected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Tangent" }).click();
  d = page.getByRole("textbox", { name: "Distance" });
  await d.fill("6");
  await d.press("Enter");
  await expect(page.getByText("Extended Surface 2 by 6 mm")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Extend 2, 6 mm at a tangent, 1 edge of Surface 2/ })).toBeVisible();

  // Trim: the surface, the body that cuts it, then the piece beyond the cut.
  await page.getByRole("button", { name: "Trim", exact: true }).click();
  await expect(page.getByText("Click the surface to trim.").first()).toBeVisible({ timeout: 20_000 });
  await click(page, 0, 0, 23);
  await expect(page.getByText("Click the body that cuts Surface 1.").first()).toBeVisible();
  await click(page, 11, 0, 10);
  await expect(page.getByText("Click the pieces of Surface 1 to remove.").first()).toBeVisible();
  await click(page, 11.5, 0, 23);
  await expect(page.getByText("1 selected", { exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Trimmed Surface 1")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Trim 1, Surface 1 along Surface 2, 1 piece removed/ })).toBeVisible();
  // The cutting surface is still there.
  await expect(page.getByRole("treeitem", { name: /Surface 2/ })).toBeVisible();

  // What is left of Surface 1 is two faces on one plane: Merge faces makes them one (#881). A box has none to merge.
  await page.getByRole("button", { name: "Merge faces", exact: true }).click();
  await expect(page.getByText("Click the body whose faces to merge.").first()).toBeVisible({ timeout: 20_000 });
  await click(page, 0, -10, 10);
  await expect(page.getByText("No two faces of this body lie on the same surface, so there is nothing to merge.")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("6 faces now", { exact: true })).toBeVisible();
  await click(page, 0, 0, 23);
  await expect(page.getByText(/Enter merges the faces of Surface 1/).first()).toBeVisible();
  // The panel counts them before OK.
  await expect(page.getByText("2 faces now, 1 face after")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Enter");
  await expect(page.getByText("Merged the faces of Surface 1 that lie on the same surface")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Merge faces 1, Faces of Surface 1 on the same surface/ })).toBeVisible();
});

// A flange stood up from an edge of a box (#872).
test("rule a surface up from a box's edge", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.waitForTimeout(800);

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: "Ruled surface", exact: true }).click();
  await expect(page.getByText("Click the edges to rule a surface from.").first()).toBeVisible({ timeout: 20_000 });
  await click(page, 10, 0, 20);
  await expect(page.getByText("1 selected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Along" }).click();
  const d = page.getByRole("textbox", { name: "Distance" });
  await d.fill("4");
  await d.press("Enter");
  await expect(page.getByText("Made a ruled surface 4 mm wide from 1 edge of Box 1")).toBeVisible();
  await expect(page.getByRole("treeitem", { name: /Surface 1/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Ruled surface 1, 4 mm along the face, 1 edge of Box 1/ })).toBeVisible();
});

// Split body with a surface (#882): a strip ruled up from a box's edge at 30° stops at the edge, so the split asks for
// Extend; extended, it cuts a 2,309 mm³ wedge off the 8,000 mm³ box, and the strip stays.
test("split a box along a surface that has to be extended", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.waitForTimeout(800);

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: "Ruled surface", exact: true }).click();
  await expect(page.getByText("Click the edges to rule a surface from.").first()).toBeVisible({ timeout: 20_000 });
  await click(page, 10, 0, 20);
  await expect(page.getByText("1 selected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Along" }).click();
  const angle = page.getByRole("textbox", { name: "Angle" });
  await angle.fill("30");
  await angle.press("Tab");
  const d = page.getByRole("textbox", { name: "Distance" });
  await d.fill("4");
  await d.press("Enter");
  await expect(page.getByText("Made a ruled surface 4 mm wide from 1 edge of Box 1")).toBeVisible();

  await page.getByRole("tab", { name: "Model" }).click();
  await page.getByRole("button", { name: "Modify", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Split/ }).click();
  const panel = page.getByRole("group", { name: "Split body options" });
  await expect(panel.getByText("Click the body to split.")).toBeVisible({ timeout: 20_000 });
  await click(page, 0, 0, 20);
  await expect(panel.getByRole("group", { name: "Halves to keep" })).toBeVisible();
  // The strip, clicked in its middle, is what the box is split along.
  await click(page, 11, 0, 21.7);
  await expect(panel.getByText("Surface 1")).toBeVisible();
  await expect(panel.getByRole("alert")).toContainText("Tick Extend the surface", { timeout: 20_000 });
  await panel.getByRole("checkbox", { name: "Extend the surface" }).check();
  await expect(panel.getByRole("alert")).toHaveCount(0, { timeout: 20_000 });
  await page.keyboard.press("Enter");
  await expect(page.getByText("Split Box 1")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Split 1, Box 1 along Surface 1, both halves kept/ })).toBeVisible();
  await page.getByRole("treeitem", { name: /Box 1 \(2\)/ }).click();
  await expect(page.getByText("5,690.6 mm³")).toBeVisible({ timeout: 20_000 });
});

// Boundary fill (#875): a box's top taken off leaves an open box and a lid; the space the two close off is filled
// with a new 8,000 mm³ solid, and both walls stay.
test("fill the space an open box and its lid close off", async ({ page }) => {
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

  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Boundary fill/ }).click();
  await expect(page.getByText("Click the surfaces and bodies round the space to fill.").first()).toBeVisible({ timeout: 20_000 });
  const panel = page.getByRole("group", { name: "Boundary fill options" });
  await click(page, 10, 0, 10);
  await expect(panel.getByText("1 selected", { exact: true })).toBeVisible();
  await click(page, 0, 0, 20);
  await expect(panel.getByText("2 selected", { exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Filled the space between 2 bodies")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Boundary fill 1, Between 2 parts/ })).toBeVisible();
  await page.getByRole("treeitem", { name: /Fill 1/ }).click();
  await expect(page.getByText("8,000 mm³")).toBeVisible({ timeout: 20_000 });
});

// Delete face (#884): a fillet taken off a box by deleting its round face; the flat faces beside it grow back to a
// sharp corner, so the box holds 8,000 mm³ again. Then the top deleted with the gap left open leaves an open box.
test("delete a fillet's face to get the sharp corner back", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.waitForTimeout(800);

  await page.keyboard.press("g");
  await click(page, 10, -10, 10);
  await expect(page.getByText("1 edge on Box 1.")).toBeVisible();
  await page.getByRole("textbox", { name: "Radius" }).fill("4");
  await page.getByRole("textbox", { name: "Radius" }).press("Enter");
  await expect(page.getByText("Filleted 1 edge of Box 1, 4 mm")).toBeVisible();

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: "Modify", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Delete face/ }).click();
  await expect(page.getByText("Click the faces to delete.").first()).toBeVisible({ timeout: 20_000 });
  const panel = page.getByRole("group", { name: "Delete face options" });
  const gap = panel.getByRole("group", { name: "Gap" });
  await expect(gap.getByRole("button", { name: "Heal" })).toHaveAttribute("aria-pressed", "true");
  // The middle of the round face: 4 mm in from the corner along both sides, less the radius times 1 − 1/√2.
  await click(page, 8.83, -8.83, 10);
  await expect(panel.getByText("1 selected", { exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Deleted 1 face of Box 1")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Delete face 1, 1 face off Box 1, healed/ })).toBeVisible();
  await page.getByRole("treeitem", { name: /Box 1/ }).click();
  await expect(page.getByText("8,000 mm³")).toBeVisible({ timeout: 20_000 });

  await page.getByRole("button", { name: "Modify", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Delete face/ }).click();
  await gap.getByRole("button", { name: "Open" }).click();
  await click(page, 0, 0, 20);
  await expect(panel.getByText("1 selected", { exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Deleted 1 face of Box 1, left open")).toBeVisible();
});

// Replace face (#884): a box's top gives way to a surface 6 mm above it, so the box grows to meet the surface and
// holds 20 × 20 × 26 mm; the surface stays.
test("replace a box's top with a surface above it", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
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
  const d = page.getByRole("textbox", { name: "Distance" });
  await d.fill("6");
  await d.press("Enter");
  await expect(page.getByText("Made a surface 6 mm outside 1 face of Box 1")).toBeVisible();

  await page.getByRole("button", { name: "Modify", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Replace face/ }).click();
  await expect(page.getByText("Click the faces to replace, on a solid.").first()).toBeVisible({ timeout: 20_000 });
  const panel = page.getByRole("group", { name: "Replace face options" });
  // The surface comes first by mistake: it is turned away with the reason.
  await click(page, 0, 0, 26);
  await expect(page.getByText("Surface 1 is a surface. Click the faces to replace on a solid first")).toBeVisible();
  // The corner of the box's top nearest the eye, clear of the surface above it.
  await click(page, 9, -9, 20);
  await expect(panel.getByText("1 selected", { exact: true })).toBeVisible();
  await click(page, 0, 0, 26);
  await expect(panel.getByText("Surface 1")).toBeVisible();
  await panel.getByRole("checkbox", { name: "Extend the surface" }).check();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Replaced 1 face of Box 1 with Surface 1")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Replace face 1, 1 face of Box 1 with Surface 1/ })).toBeVisible();
  await expect(page.getByRole("treeitem", { name: /Surface 1/ })).toBeVisible();
  await page.getByRole("treeitem", { name: /Box 1/ }).click();
  await expect(page.getByText("10,400 mm³")).toBeVisible({ timeout: 20_000 });
});

/** Tessellate (#896): a library cylinder becomes a mesh, and Smooth then works on it as it would on an STL. */
test("a body is made a mesh with Tessellate, then smoothed", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  const ed = await new Editor(page).open();
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Cylinder", exact: true }).click();
  await expect(page.getByText("Added a cylinder")).toBeVisible();
  await ed.view.preset("iso");

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: /^Tessellate/ }).click();
  const panel = page.getByRole("group", { name: "Tessellate options" });
  await ed.view.clickUntil(0, 0, 10, panel.getByText("Cylinder 1"));
  await panel.getByRole("button", { name: "OK" }).click();
  await expect(page.getByText("Made Cylinder 1 a mesh, within 0.1 mm")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Tessellate 1, Cylinder 1 made a mesh, within 0\.1 mm of its shape/ })).toBeVisible();

  await page.getByRole("button", { name: /^Smooth/ }).click();
  const smooth = page.getByRole("group", { name: "Smooth options" });
  await ed.view.clickUntil(0, 0, 10, smooth.getByText("Cylinder 1"));
  await smooth.getByRole("button", { name: "OK" }).click();
  await expect(page.getByText("Smoothed Cylinder 1, strength 50%")).toBeVisible();
  // Both steps built: the body still checks as one closed skin.
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  const card = page.getByRole("group", { name: "Check geometry options" });
  await ed.view.clickUntil(0, 0, 10, card.getByText("Cylinder 1", { exact: true }));
  await expect(card.getByText(/Nothing wrong found\./)).toBeVisible({ timeout: 30_000 });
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

// Erase and fill (#891): on an imported mesh Delete face starts on Fill, since a mesh's faces can't grow to heal. The
// top of a cube is erased and a flat patch put in its place, so the body is still closed.
test("erase a face of an imported mesh and fill the gap", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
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
  await expect(page.getByRole("treeitem", { name: /cube/ })).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(800);

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: "Modify", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Delete face/ }).click();
  await expect(page.getByText("Click the faces to delete.").first()).toBeVisible({ timeout: 20_000 });
  const panel = page.getByRole("group", { name: "Delete face options" });
  await click(page, 0, 0, 20);
  await expect(panel.getByText("1 selected", { exact: true })).toBeVisible();
  await expect(panel.getByRole("group", { name: "Gap" }).getByRole("button", { name: "Fill" })).toHaveAttribute("aria-pressed", "true");
  // Grow (#857) spreads the pick over the smooth area round it. A cube's sides turn by 90°, so at 30° it stays put,
  // and at 100° it goes right round.
  await panel.getByRole("button", { name: "Grow" }).click();
  await expect(page.getByText("Nothing more to take in within 30°")).toBeVisible();
  const angle = panel.getByRole("textbox", { name: /Up to/ });
  await angle.fill("100");
  await angle.press("Enter");
  await panel.getByRole("button", { name: "Grow" }).click();
  await expect(panel.getByText("6 selected", { exact: true })).toBeVisible();
  await panel.getByRole("button", { name: "Take every face out" }).click();
  await click(page, 0, 0, 20);
  await expect(panel.getByText("1 selected", { exact: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Deleted 1 face of cube and filled the gap")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Delete face 1, 1 face off cube, filled/ })).toBeVisible();
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  await expect(page.getByRole("group", { name: "Check geometry options" }).getByText(/Nothing wrong found\./)).toBeVisible({ timeout: 60_000 });
});
