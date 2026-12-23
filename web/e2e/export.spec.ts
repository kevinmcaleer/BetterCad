import { expect, test, type Page } from "@playwright/test";
import { bodyRows, renameModel } from "./pages/editor";
import { dropBall } from "./pages/stl";

const triangles = async (page: Page) => {
  const status = page.getByRole("dialog", { name: "Export" }).getByRole("status").filter({ hasText: "triangles" });
  await expect(status).toBeVisible({ timeout: 60_000 });
  return Number((await status.textContent())!.match(/≈ ([\d,]+) triangles/)![1]!.replace(/,/g, ""));
};

test("exports a sphere as STL at the chosen resolution, from the kernel", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.showOpenFilePicker = async () => [];
    w.showSaveFilePicker = async (o: { suggestedName: string }) => ({
      kind: "file",
      name: o.suggestedName,
      createWritable: async () => ({
        write: async (d: Blob) => {
          w.__export = { name: o.suggestedName, bytes: [...new Uint8Array(await d.arrayBuffer())] };
        },
        close: async () => {},
      }),
    });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Sphere", exact: true }).click();
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  await renameModel(page, "Ball");

  await page.keyboard.press("ControlOrMeta+e");
  const dialog = page.getByRole("dialog", { name: "Export" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Draft" }).click();
  const draft = await triangles(page);
  await dialog.getByRole("button", { name: "Fine" }).click();
  await expect(dialog.getByText("Within 0.005 mm of the true surface")).toBeVisible();
  // The count is worked out again in the worker: it shows the draft count until the fine mesh is in.
  await expect.poll(() => triangles(page), { timeout: 30_000 }).toBeGreaterThan(draft);
  const fine = await triangles(page);

  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByText("Exported Ball.stl")).toBeVisible({ timeout: 30_000 });
  await expect(dialog).toHaveCount(0);
  const out = await page.evaluate(() => (window as unknown as { __export: { name: string; bytes: number[] } }).__export);
  expect(out.name).toBe("Ball.stl");
  const bytes = new Uint8Array(out.bytes);
  expect(new TextDecoder().decode(bytes.subarray(0, 14))).toBe("BetterCad Ball");
  const count = new DataView(bytes.buffer).getUint32(80, true);
  expect(count).toBe(fine);
  expect(bytes.length).toBe(84 + 50 * count);
});

test("STEP shows the solid count instead of a resolution, and downloads where it can't save in place", async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
    delete (window as unknown as Record<string, unknown>).showOpenFilePicker;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Export…/ }).click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await dialog.getByRole("button", { name: "STEP" }).click();
  await expect(dialog.getByRole("group", { name: "Resolution" })).toHaveCount(0);
  await expect(dialog.getByText("1 solid, exact")).toBeVisible({ timeout: 60_000 });
  const download = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  expect((await download).suggestedFilename()).toBe("Untitled model.step");
});

// Meshes held as triangles (#854, #887): a 100,000 triangle STL is split in two along a plane and exported again. It
// is too big to be an OpenCascade body, so both the split and the export work on its triangles.
test("split a 100,000 triangle STL and export the halves @journey", async ({ page }) => {
  test.setTimeout(300_000);
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.showOpenFilePicker = async () => [];
    w.showSaveFilePicker = async (o: { suggestedName: string }) => ({
      kind: "file",
      name: o.suggestedName,
      createWritable: async () => ({
        write: async (d: Blob) => {
          const bytes = await d.arrayBuffer();
          w.__export = { name: o.suggestedName, length: bytes.byteLength, count: new DataView(bytes).getUint32(80, true) };
        },
        close: async () => {},
      }),
    });
  });
  await page.goto("/");
  await expect(page.locator(".bc-view-engine")).toHaveCount(0, { timeout: 60_000 });
  const view = (await page.getByTestId("view-canvas").boundingBox())!;
  expect(await dropBall(page)).toBe(100_800);
  await page.getByRole("treeitem", { name: /ball/ }).click();
  await expect(page.getByText("33,504.3 mm³")).toBeVisible({ timeout: 90_000 });
  await page.keyboard.press("Escape");

  await page
    .getByRole("toolbar", { name: "Model tools" })
    .getByRole("button", { name: /^Split body/ })
    .click();
  const panel = page.getByRole("group", { name: "Split body options" });
  await expect(async () => {
    await page.mouse.click(view.x + view.width / 2, view.y + view.height / 2);
    await expect(panel.getByRole("group", { name: "Halves to keep" })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await panel.getByRole("button", { name: "XY" }).click();
  await expect(panel.getByRole("button", { name: "XY", pressed: true })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Split ball")).toBeVisible({ timeout: 60_000 });
  await expect(bodyRows(page)).toHaveCount(2);
  // Half the ball each, with the cut filled.
  await page.getByRole("treeitem", { name: /ball \(2\)/ }).click();
  await expect(page.getByText(/^16,75\d(\.\d)? mm³$/)).toBeVisible({ timeout: 60_000 });

  await renameModel(page, "Halves");
  await page.keyboard.press("ControlOrMeta+e");
  const dialog = page.getByRole("dialog", { name: "Export" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByText("Exported Halves.stl")).toBeVisible({ timeout: 60_000 });
  const out = await page.evaluate(() => (window as unknown as { __export: { name: string; length: number; count: number } }).__export);
  expect(out.name).toBe("Halves.stl");
  // Every triangle of the ball, and the two flat cuts.
  expect(out.count).toBeGreaterThan(100_800);
  expect(out.length).toBe(84 + 50 * out.count);
});
