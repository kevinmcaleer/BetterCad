import { expect, test } from "@playwright/test";
import { fakeApi } from "./fakeApi";

/** An admin looks at someone's saved model read-only from the admin console, leaving no trace. */

const SAVE = { timeout: 15_000 };

test("an admin opens someone's model read-only and nothing is written", async ({ page, context }) => {
  const server = await fakeApi(context);
  await server.signIn(context, "Ada");
  await page.goto("/");
  await page.getByRole("button", { name: "Library" }).click();
  await page.getByRole("button", { name: "Box", exact: true }).click();
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "Save to your account…" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Gripper");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "File", exact: true })).toHaveAccessibleDescription("Saved to your account", SAVE);
  const model = [...server.models.values()][0]!;
  await page.close();

  await server.signIn(context, "Kev");
  const admin = await context.newPage();
  const from = server.log.length;
  await admin.goto(`/#/admin/model/${model.id}`);
  await expect(admin.getByText(/Read-only: Ada.s model/)).toBeVisible();
  await expect(admin.getByRole("treeitem", { name: /Box 1/ })).toBeVisible();
  await expect(admin.getByText("by Ada")).toBeVisible();
  await expect(admin.getByRole("button", { name: "Open a copy" })).toHaveCount(0);

  // Changing and saving both refuse.
  await admin.getByRole("treeitem", { name: /Box 1/ }).click();
  await admin.keyboard.press("Delete");
  await expect(admin.getByRole("treeitem", { name: /Box 1/ })).toBeVisible();
  await admin.keyboard.press("ControlOrMeta+s");
  await expect(admin.getByText("This is read-only. Nothing you change here is saved.").first()).toBeVisible();

  // Back to the admin console, and nothing was sent but reads.
  await admin.getByRole("button", { name: "Back to admin" }).click();
  await expect(admin).toHaveURL(/#\/admin$/);
  // Nothing about models, versions, pictures or files. (The admin's own theme and page counts are theirs.)
  const writes = server.log.slice(from).filter((r) => /^(PUT|POST|PATCH|DELETE) (models|blobs|me|projects|folders)/.test(r));
  expect(writes).toEqual([]);
  expect(model.versions).toHaveLength(1);
});
