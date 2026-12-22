import { expect, test } from "@playwright/test";
import { Editor, bodyRows } from "./pages/editor";

/** Split body (#406): a 20 mm box split along YZ through its middle, both halves kept: two 4,000 mm³ bodies. */
test("split a box in two along a plane", async ({ page }) => {
  test.setTimeout(90_000);
  const ed = await new Editor(page).open();
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await expect(page.getByText("Added a box")).toBeVisible();
  await ed.view.preset("iso");

  await page
    .getByRole("toolbar", { name: "Model tools" })
    .getByRole("button", { name: /^Split body/ })
    .click();
  const panel = page.getByRole("group", { name: "Split body options" });
  await expect(panel.getByText("Click the body to split.")).toBeVisible();
  await ed.view.clickUntil(0, 0, 20, panel.getByRole("group", { name: "Halves to keep" }));
  // It starts along YZ through the box's middle, ready to pick another plane; the YZ button keeps that one.
  await expect(panel.getByRole("button", { name: "Face", pressed: true })).toBeVisible();
  await panel.getByRole("button", { name: "YZ" }).click();
  await expect(panel.getByRole("button", { name: "YZ", pressed: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Split Box 1")).toBeVisible();
  await expect(bodyRows(page)).toHaveCount(2);
  await expect(page.getByRole("button", { name: /Split 1/ })).toBeVisible();

  await page.getByRole("treeitem", { name: /Box 1 \(2\)/ }).click();
  await expect(page.getByText("4,000 mm³")).toBeVisible({ timeout: 20_000 });
});

/** A 10 mm cube as an ASCII STL, as a slicer or a download site would write it. */
function cubeStl(): string {
  const c = (i: number) => [i & 1 ? 10 : 0, i & 2 ? 10 : 0, i & 4 ? 10 : 0];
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

/** Plane cut (#887): an imported STL is split like any body, and each half is a closed solid with a flat cut. */
test("split an imported STL in two along a plane", async ({ page }) => {
  test.setTimeout(120_000);
  await new Editor(page).open();
  const box = (await page.getByTestId("view-canvas").boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.evaluate(
    ({ text, x, y }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([text], "cube.stl"));
      const target = document.querySelector("[data-testid='view-canvas']")!;
      for (const type of ["dragenter", "dragover", "drop"])
        target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    },
    { text: cubeStl(), x, y },
  );
  await expect(page.getByText(/Imported 1 body from cube\.stl/)).toBeVisible({ timeout: 30_000 });

  await page
    .getByRole("toolbar", { name: "Model tools" })
    .getByRole("button", { name: /^Split body/ })
    .click();
  const panel = page.getByRole("group", { name: "Split body options" });
  await expect(panel.getByText("Click the body to split.")).toBeVisible();
  // The cube was dropped at the middle of the view, so that is where it stands.
  await expect(async () => {
    await page.mouse.click(x, y);
    await expect(panel.getByRole("group", { name: "Halves to keep" })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await panel.getByRole("button", { name: "XY" }).click();
  await expect(panel.getByRole("button", { name: "XY", pressed: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Split cube")).toBeVisible();
  await expect(bodyRows(page)).toHaveCount(2);

  // Half of 1,000 mm³ each: the cut was filled, so both are solids.
  await page.getByRole("treeitem", { name: /cube \(2\)/ }).click();
  await expect(page.getByText("500 mm³")).toBeVisible({ timeout: 20_000 });
});
