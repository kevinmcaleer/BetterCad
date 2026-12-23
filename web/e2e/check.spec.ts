import { dropBall } from "./pages/stl";
import { expect, test, type Page } from "@playwright/test";

type View = { __bcView: { project(p: number[]): { x: number; y: number } } };

async function click(page: Page, x: number, y: number, z: number) {
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  const q = await page.evaluate((p) => (window as unknown as View).__bcView.project(p), [x, y, z]);
  await page.mouse.move(box.x + q.x, box.y + q.y, { steps: 3 });
  await page.mouse.down();
  await page.mouse.up();
}

// Check geometry (#859, #861): a sound box has nothing wrong; with its top taken off it has one hole, which the card
// lists in plain words and the view goes to. Close holes then makes it a solid again.
test("check a box, open it, find the hole and close it", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await page.waitForTimeout(800);

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  const card = page.getByRole("group", { name: "Check geometry options" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await click(page, 10, 0, 10);
  await expect(card.getByText("Box 1")).toBeVisible();
  await expect(card.getByText(/Nothing wrong found\. Checked 12 triangles/)).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText("Yes, 8,000 mm³")).toBeVisible();
  await card.getByRole("button", { name: "Close" }).click();
  await expect(card).toHaveCount(0);

  await page.getByRole("button", { name: /^Unstitch/ }).click();
  await expect(page.getByText("Click the faces to take off their body.").first()).toBeVisible({ timeout: 20_000 });
  await click(page, 0, 0, 20);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Took 1 face off Box 1 as a surface")).toBeVisible();
  // The lid is in the way of the open box: hide it.
  await page.getByRole("treeitem", { name: /Surface 1/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Hide/ }).first().click();

  await page.getByRole("button", { name: /^Check geometry/ }).click();
  await click(page, 10, 0, 10);
  await expect(card.getByText("No, 1 hole")).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText("No, it is open")).toBeVisible();
  await expect(card.getByText("1 kind of problem found.", { exact: false })).toBeVisible();
  const hole = card.getByRole("button", { name: /^1 hole/ });
  await hole.click();
  await expect(hole).toHaveAttribute("aria-pressed", "true");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/check-hole.png` });
  // Esc puts the check away.
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);

  // Close holes (#864) fills it, and the check then finds a solid again.
  await page.getByRole("button", { name: /^Close holes/ }).click();
  await expect(page.getByText("Click a body with holes: a surface, or an import with gaps.").first()).toBeVisible({ timeout: 20_000 });
  await click(page, 10, 0, 10);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Closed the holes of Box 1")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Close holes 1, Every hole of Box 1/ })).toBeVisible();
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  await click(page, 10, 0, 10);
  await expect(card.getByText(/Nothing wrong found\./)).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText("Yes, 8,000 mm³")).toBeVisible();

  // Taken back, the hole is there again, and the card's own Close holes button fixes it without leaving the card.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(card.getByText("No, 1 hole")).toBeVisible({ timeout: 20_000 });
  await card.getByRole("button", { name: "Close holes", exact: true }).click();
  await expect(card.getByText(/Nothing wrong found\./)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: /^Close holes 1, Every hole of Box 1/ })).toBeVisible();
});

// Check geometry sits with the other print checks (#869): the Inspect tab's Print group opens the same card.
test("the Inspect tab's Print group opens Check geometry", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });

  await page.getByRole("tab", { name: "Inspect" }).click();
  const print = page.getByRole("banner").getByRole("group", { name: "Print" });
  await expect(print.getByRole("button", { name: /^Check overhangs/ })).toBeVisible();
  await print.getByRole("button", { name: /^Check geometry/ }).click();
  await expect(page.getByRole("group", { name: "Check geometry options" })).toBeVisible({ timeout: 20_000 });
});

// A big download with a hole (#854, #864): a body in seconds, held as its triangles, and its hole found and closed
// on them, where sewing took minutes and the solid route had to refuse the repair. One journey, not two: drawing
// 90,000 triangles without a graphics card keeps a CI runner busy, and the tests beside it then run out of time.
test("a 90,000 triangle STL with a hole is a body in seconds, and Close holes makes it solid @journey", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  expect(await dropBall(page, 20, 226, 224, "ball.stl", 20)).toBe(92_064);
  await expect(page.getByRole("treeitem", { name: /ball/ })).toBeVisible({ timeout: 30_000 });

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  const card = page.getByRole("group", { name: "Check geometry options" });
  await expect(card.getByText("No, 1 hole")).toBeVisible({ timeout: 45_000 });
  await card.getByRole("button", { name: "Close holes", exact: true }).click();
  await expect(card.getByText(/Nothing wrong found\. Checked 92,\d\d\d triangles/)).toBeVisible({ timeout: 45_000 });
  await expect(card.getByText(/^Yes, 33,\d\d\d mm³/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Close holes 1, Every hole of ball/ })).toBeVisible();
});

/** Boxes saved in one ASCII STL: each a cube of `size` mm with its low corner at `at` on every axis, facing inwards when `inwards`. */
function boxesStl(boxes: { at: number; size: number; inwards?: boolean }[]): string {
  const box = ({ at, size, inwards }: { at: number; size: number; inwards?: boolean }) => {
    const c = (i: number) => [at + (i & 1 ? size : 0), at + (i & 2 ? size : 0), at + (i & 4 ? size : 0)];
    return [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 1, 5, 4],
      [2, 6, 7, 3],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
    ]
      .flatMap(([a, b, d, e]) => [
        [c(a!), c(b!), c(d!)],
        [c(a!), c(d!), c(e!)],
      ])
      .map((t) => (inwards ? [t[0]!, t[2]!, t[1]!] : t));
  };
  const facets = boxes.flatMap(box).map((t) => `facet normal 0 0 0\nouter loop\n${t.map((p) => `vertex ${p.join(" ")}`).join("\n")}\nendloop\nendfacet`);
  return `solid boxes\n${facets.join("\n")}\nendsolid boxes\n`;
}
/** Drops an STL's text on the view. */
async function dropStl(page: Page, name: string, text: string) {
  const view = (await page.getByTestId("view-canvas").boundingBox())!;
  await page.evaluate(
    ({ text, name, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], name));
      const target = document.querySelector("[data-testid='view-canvas']")!;
      for (const type of ["dragenter", "dragover", "drop"])
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    },
    { text, name, x: view.x + view.width / 2, y: view.y + view.height / 2 },
  );
}

// Join pieces (#866): a download made of parts pushed through each other is not a solid until they are one skin.
test("an STL of two boxes that run through each other becomes one solid with Join pieces", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  // Two 10 mm boxes, one through the corner of the other.
  await dropStl(
    page,
    "pair.stl",
    boxesStl([
      { at: 0, size: 10 },
      { at: 5, size: 10 },
    ]),
  );
  await expect(page.getByRole("treeitem", { name: /pair/ })).toBeVisible({ timeout: 30_000 });

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  const card = page.getByRole("group", { name: "Check geometry options" });
  await expect(card.getByText(/pair is 2 separate pieces in one body/)).toBeVisible({ timeout: 45_000 });
  await card.getByRole("button", { name: "Join pieces", exact: true }).click();
  // One skin now: the note goes, and the volume is the two boxes less what they shared.
  await expect(card.getByText(/^Yes, 1,875 mm³/)).toBeVisible({ timeout: 45_000 });
  await expect(card.getByText(/separate pieces/)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Join pieces 1, Pieces of pair that run into each other, made one/ })).toBeVisible();
});

// A hollow (#866): a skin facing inwards inside another is empty space, not a second piece.
test("an STL of a box with a hollow in it is one solid, less the hollow", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => localStorage.removeItem("bettercad.toolbar"));
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await dropStl(
    page,
    "shell.stl",
    boxesStl([
      { at: 0, size: 10 },
      { at: 3, size: 4, inwards: true },
    ]),
  );
  await expect(page.getByText(/Imported 1 body from shell\.stl/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/not one solid|not a solid/)).toHaveCount(0);

  await page.getByRole("tab", { name: "Surface" }).click();
  await page.getByRole("button", { name: /^Check geometry/ }).click();
  const card = page.getByRole("group", { name: "Check geometry options" });
  await expect(card.getByText(/^Yes, 936 mm³/)).toBeVisible({ timeout: 45_000 });
  await expect(card.getByText(/Nothing wrong found/)).toBeVisible();
  await expect(card.getByRole("button", { name: "Join pieces" })).toHaveCount(0);
});
