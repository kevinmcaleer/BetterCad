import { expect, test, type Page } from "@playwright/test";
import { openViewMenu } from "./pages/editor";

async function addShape(page: Page, name: string) {
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name, exact: true }).click();
}

const canvas = (page: Page) => page.getByTestId("view-canvas");

test("the 3D view draws and a click on a part selects it", async ({ page }) => {
  await page.goto("/");
  await addShape(page, "Box");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("treeitem", { name: /Box 1/ })).toHaveAttribute("aria-selected", "false");
  const box = (await canvas(page).boundingBox())!;
  // The first part is framed, so the middle of the view is on it.
  await page.waitForTimeout(500);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByRole("treeitem", { name: /Box 1/ })).toHaveAttribute("aria-selected", "true");
  // A click on empty space clears it.
  await page.mouse.click(box.x + 20, box.y + box.height - 20);
  await expect(page.getByRole("treeitem", { name: /Box 1/ })).toHaveAttribute("aria-selected", "false");
});

test("presets, orbit and the pick filter", async ({ page }) => {
  await page.goto("/");
  await addShape(page, "Box");
  await page.getByRole("application", { name: /3D view/ }).focus();
  await page.keyboard.press("2");
  await expect(page.getByRole("application", { name: /3D view/ })).toHaveAttribute("data-view", "front");
  // Arrow keys turn the view, so it is no longer a preset.
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("application", { name: /3D view/ })).not.toHaveAttribute("data-view", "front");
  await page.keyboard.press("3");
  await expect(page.getByRole("application", { name: /3D view/ })).toHaveAttribute("data-view", "side");
  // Home is the corner view, not a side view.
  await page.keyboard.press("Home");
  await expect(page.getByRole("application", { name: /3D view/ })).not.toHaveAttribute("data-view", "side");

  await page.keyboard.press("Shift+2");
  await expect(page.getByRole("application", { name: /3D view/ })).toHaveAttribute("data-pick", "face");
  await page.waitForTimeout(400);
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.locator(".bc-help")).toContainText(/Face \d of Box 1 picked/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".bc-help")).not.toContainText("picked");
});

test("the view cube turns the view", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Look from the top" }).click();
  await expect(page.getByRole("application", { name: /3D view/ })).toHaveAttribute("data-view", "top");
});

test("the view cube's house and menu", async ({ page }) => {
  await page.goto("/");
  await addShape(page, "Box");
  const cube = page.getByRole("group", { name: "View cube" });
  await cube.getByRole("button", { name: "Look from the top" }).click();
  await expect(page.getByRole("application", { name: /3D view/ })).toHaveAttribute("data-view", "top");
  await cube.hover();
  await cube.getByRole("button", { name: "Go home" }).click();
  await expect(page.getByRole("application", { name: /3D view/ })).not.toHaveAttribute("data-view", "top");

  // Perspective and orthographic live in the cube's menu now.
  await cube.getByRole("button", { name: "View cube options" }).click();
  await page.getByRole("menuitemradio", { name: "Orthographic" }).click();
  await cube.getByRole("button", { name: "View cube options" }).click();
  await expect(page.getByRole("menuitemradio", { name: "Orthographic" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("menuitem", { name: "Reset home" })).toBeDisabled();

  // A home of your own: look from the front, set it, go elsewhere, then home brings you back.
  await page.keyboard.press("Escape");
  await page.getByRole("application", { name: /3D view/ }).focus();
  await page.keyboard.press("2");
  await cube.getByRole("button", { name: "View cube options" }).click();
  await page.getByRole("menuitem", { name: "Set as home view" }).click();
  await page.getByRole("application", { name: /3D view/ }).focus();
  await page.keyboard.press("4");
  await expect(page.getByRole("application", { name: /3D view/ })).toHaveAttribute("data-view", "top");
  await page.keyboard.press("Home");
  await expect(page.getByRole("application", { name: /3D view/ })).toHaveAttribute("data-view", "front");
  await cube.getByRole("button", { name: "View cube options" }).click();
  await page.getByRole("menuitem", { name: "Reset home" }).click();
  await page.keyboard.press("Home");
  await expect(page.getByRole("application", { name: /3D view/ })).not.toHaveAttribute("data-view", "front");
});

test("sit on floor: the cube menu drops the model onto the floor as a timeline step", async ({ page }) => {
  await page.goto("/");
  await addShape(page, "Box");
  await page.keyboard.press("Escape");
  // A new box already sits on the floor, so nothing moves and no step is added.
  await openViewMenu(page);
  await expect(page.getByRole("menuitem", { name: "Set as home view" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Sit on floor" }).click();
  await expect(page.getByText("The model already sits on the floor").first()).toBeVisible();
});

test("section: click a face, then type how far", async ({ page }) => {
  await page.goto("/");
  await addShape(page, "Box");
  await page.getByRole("application", { name: /3D view/ }).focus();
  await page.keyboard.press("x");
  await page.waitForTimeout(400);
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const offset = page.getByRole("textbox", { name: /Offset/ });
  await expect(offset).toBeVisible();
  await offset.fill("-5");
  await offset.press("Enter");
  await expect(offset).toHaveValue("-5");
  // It is saved under Analysis in the browser, applied.
  await expect(page.getByRole("button", { name: "Hide Section 1" })).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  // Turn it off and cut again for a second one; showing one turns the other off, as one cut shows at a time.
  await page.getByRole("button", { name: "Hide Section 1" }).click();
  await page.getByRole("application", { name: /3D view/ }).focus();
  await page.keyboard.press("x");
  await expect(page.getByText("Click a face to add a section.")).toBeVisible();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByRole("button", { name: "Hide Section 2" })).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Show Section 1" }).click();
  await expect(page.getByRole("button", { name: "Show Section 2" })).toBeVisible();
  // Double-click one to edit it.
  await page
    .getByRole("treeitem", { name: /^Section 1/ })
    .getByRole("button", { name: "Section 1", exact: true })
    .dblclick();
  await expect(offset).toHaveValue("-5");
  await expect(page.getByRole("button", { name: "Hide Section 1" })).toBeVisible();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.getByText("Click a face to add a section.")).toBeVisible();
  await expect(page.getByRole("treeitem", { name: /^Section 1/ })).toHaveCount(0);
});

test("section: bodies made while it is on are cut too", async ({ page }) => {
  await page.goto("/");
  await addShape(page, "Box");
  await page.getByRole("application", { name: /3D view/ }).focus();
  await page.keyboard.press("x");
  await page.waitForTimeout(400);
  const box = (await canvas(page).boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const offset = page.getByRole("textbox", { name: /Offset/ });
  await offset.fill("-5");
  await offset.press("Enter");
  await expect(page.getByRole("button", { name: "Hide Section 1" })).toBeVisible();
  // A new body (as a rebuild makes while the arrow is dragged) is cut like the rest.
  await addShape(page, "Cylinder");
  await expect(page.getByRole("treeitem", { name: /Cylinder 1/ })).toBeVisible();
  type Obj = { isMesh?: boolean; visible: boolean; material?: { type: string; clippingPlanes: unknown[] | null } };
  const uncut = () =>
    page.evaluate(() => {
      let n = 0;
      (window as unknown as { __bcView: { scene: { traverse(fn: (o: Obj) => void): void } } }).__bcView.scene.traverse((o) => {
        if (o.isMesh && o.material?.type === "MeshStandardMaterial" && !o.material.clippingPlanes?.length) n++;
      });
      return n;
    });
  await expect.poll(uncut).toBe(0);
});

test("named views: save one from the view menu and look from it in the browser", async ({ page }) => {
  await page.goto("/");
  await openViewMenu(page);
  await page.getByRole("menuitem", { name: /Save this view/ }).click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Name" }).fill("Bench");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Show what is in Named views" }).click();
  await page.getByRole("treeitem", { name: /^Top/ }).click();
  await expect(page.getByRole("application", { name: /3D view/ })).toHaveAttribute("data-view", "top");
  await page.getByRole("treeitem", { name: /^Bench/ }).click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Delete" })).toBeVisible();
});

test("move: drag the gizmo's X arrow and a Move step lands on the timeline", async ({ page }) => {
  await page.goto("/");
  await addShape(page, "Box");
  await page.getByRole("application", { name: /3D view/ }).focus();
  await page.keyboard.press("2");
  await page.keyboard.press("m");
  await page.waitForTimeout(500);
  const box = (await canvas(page).boundingBox())!;
  // In the front view the X arrow runs right from the part's origin; grab it a little way along.
  const o = await page.evaluate(() => (window as unknown as { __bcView: { project(p: number[]): { x: number; y: number } } }).__bcView.project([0, 0, 0]));
  const x0 = box.x + o.x + 45;
  const y0 = box.y + o.y;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x0 + 30, y0, { steps: 3 });
  await page.mouse.move(x0 + 90, y0, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByRole("textbox", { name: "X (mm)" })).not.toHaveValue("0");
});

const xs = (page: Page) =>
  page.evaluate(() =>
    [...(window as unknown as { __bcView: { bodies: Map<string, { body: { position: { x: number } } }> } }).__bcView.bodies.values()].map(
      (b) => b.body.position.x,
    ),
  );

test("move: several picked parts share one gizmo and move as one step", async ({ page }) => {
  await page.goto("/");
  await addShape(page, "Box");
  await addShape(page, "Cylinder");
  const view = page.getByRole("application", { name: /3D view/ });
  await view.focus();
  await page.keyboard.press("2");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("m");
  await expect(page.getByText(/Drag a handle to move the 2 parts as one/)).toBeVisible();
  await page.waitForTimeout(500);
  type Pivot = { __bcView: { proxy: { position: { x: number; y: number; z: number } }; project(p: number[]): { x: number; y: number } } };
  // The gizmo sits at the two parts' bottom centre, not on either part's own origin.
  const o = await page.evaluate(() => {
    const v = (window as unknown as Pivot).__bcView;
    const p = v.proxy.position;
    return v.project([p.x, p.y, p.z]);
  });
  const before = await xs(page);
  const box = (await canvas(page).boundingBox())!;
  const x0 = box.x + o.x + 45;
  const y0 = box.y + o.y;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x0 + 30, y0, { steps: 3 });
  await page.mouse.move(x0 + 90, y0, { steps: 5 });
  await page.mouse.up();
  // Both parts went the same way by the same amount, in one step.
  await expect
    .poll(async () => {
      const now = await xs(page);
      return now.length === 2 && now[0]! - before[0]! > 1 && Math.abs(now[0]! - before[0]! - (now[1]! - before[1]!)) < 0.01;
    })
    .toBe(true);
});

type Bodies = { __bcView: { bodies: Map<string, { body: { world?: boolean; position: { x: number } } }> } };
const kernelBodies = (page: Page) =>
  page.evaluate(() => [...(window as unknown as Bodies).__bcView.bodies.values()].map((o) => ({ world: !!o.body.world, x: o.body.position.x })));

test("the geometry engine loads in a worker and its solids replace the quick meshes", async ({ page }) => {
  await page.goto("/");
  await addShape(page, "Cylinder");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await expect.poll(() => kernelBodies(page)).toEqual([{ world: true, x: 0 }]);
  // A change shows at once (the quick mesh), then the rebuilt solid lands in its new place.
  const x = page.getByRole("textbox", { name: "X (mm)" });
  await x.fill("25");
  await x.press("Enter");
  await expect.poll(() => kernelBodies(page)).toEqual([{ world: true, x: 25 }]);
});

type Orbit = { __bcView: { orbitBy(dx: number, dy: number): void; invalidate(): void; setStyle(s: string): void } };
const nextFrame = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

test("the line-art outline turns with the model, not a frame behind", async ({ page }) => {
  await page.goto("/");
  await addShape(page, "Box");
  // Wait for the engine's solid: if it lands between the two shots, they differ for a reason this test isn't about.
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await expect.poll(() => kernelBodies(page)).toEqual([{ world: true, x: 0 }]);
  await page.evaluate(() => (window as unknown as Orbit).__bcView.setStyle("lineart"));
  // The save toast floats over the canvas and can come or go between the shots.
  await page.addStyleTag({ content: ".bc-toast { visibility: hidden !important; }" });
  await page.waitForTimeout(500);
  // One orbit step draws one frame. Drawing it again with the camera still should change nothing: a stale outline would.
  // Cards and toasts (Autosaved, tips, notices) come and go over the view on their own clocks, so both shots show the
  // canvas alone.
  const shot = { style: "body * { visibility: hidden !important; } [data-testid='view-canvas'] { visibility: visible !important; }" };
  await page.evaluate(() => (window as unknown as Orbit).__bcView.orbitBy(120, 40));
  await nextFrame(page);
  const turned = await canvas(page).screenshot(shot);
  await page.evaluate(() => (window as unknown as Orbit).__bcView.invalidate());
  await nextFrame(page);
  const again = await canvas(page).screenshot(shot);
  expect(turned.equals(again)).toBe(true);
});

test("the view menu turns the floor grid off, and it stays off", async ({ page }) => {
  await page.goto("/");
  const view = page.getByRole("application", { name: /3D view/ });
  await expect(view).toHaveAttribute("data-grid", "on");
  await openViewMenu(page);
  await expect(page.getByRole("menuitemcheckbox", { name: "Floor grid" })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitemcheckbox", { name: "Floor grid" }).click();
  await expect(view).toHaveAttribute("data-grid", "off");
  await page.reload();
  await expect(page.getByRole("application", { name: /3D view/ })).toHaveAttribute("data-grid", "off");
});

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true });

  test("tapping Floor grid in the Holoroom takes the room's grid down too", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("bettercad.theme", "holoroom"));
    await page.goto("/");
    const view = page.getByRole("application", { name: /3D view/ });
    const roomShown = () => page.evaluate(() => (window as unknown as { __bcView: { roomShown: boolean } }).__bcView.roomShown);
    await expect(view).toHaveAttribute("data-grid", "on");
    await expect.poll(roomShown).toBe(true);
    await page.getByRole("button", { name: "View cube options" }).tap();
    await page.getByRole("menuitemcheckbox", { name: "Floor grid" }).tap();
    await expect(view).toHaveAttribute("data-grid", "off");
    await expect.poll(roomShown).toBe(false);
    await page.getByRole("button", { name: "View cube options" }).tap();
    await expect(page.getByRole("menuitemcheckbox", { name: "Floor grid" })).toHaveAttribute("aria-checked", "false");
    await page.getByRole("menuitemcheckbox", { name: "Floor grid" }).tap();
    await expect.poll(roomShown).toBe(true);
  });
});

test("Shift+N and the view menu turn colour cycling on and off", async ({ page }) => {
  await page.goto("/");
  await addShape(page, "Box");
  await addShape(page, "Cylinder");
  const view = page.getByRole("application", { name: /3D view/ });
  await expect(view).toHaveAttribute("data-colour-cycle", "off");
  // An empty spot of the view: the strip between the top bar (docked along the top edge) and the floating panels.
  const bar = await page.locator("header.bc-top").boundingBox();
  await canvas(page).click({ position: { x: 5, y: (bar?.height ?? 46) + 5 } });
  await page.keyboard.press("Shift+N");
  await expect(view).toHaveAttribute("data-colour-cycle", "on");
  await openViewMenu(page);
  const item = page.getByRole("menuitemcheckbox", { name: /Colour cycle/ });
  await expect(item).toHaveAttribute("aria-checked", "true");
  await item.click();
  await expect(view).toHaveAttribute("data-colour-cycle", "off");
});
