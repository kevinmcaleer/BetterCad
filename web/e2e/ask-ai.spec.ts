import { expect, test, type Route } from "@playwright/test";
import { bodyRows } from "./pages/editor";

/** Ask AI with a stand-in for Claude: the page's own requests to api.anthropic.com are answered here. */
const reply = (route: Route, body: unknown) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

test("Ask AI builds a plate with a hole as steps you can undo in one go", async ({ page }) => {
  const sent: { headers: Record<string, string>; body: { messages: unknown[]; tools: { name: string }[] } }[] = [];
  await page.route("https://api.anthropic.com/v1/messages", async (route) => {
    const req = route.request();
    sent.push({ headers: req.headers(), body: req.postDataJSON() });
    if (sent.length === 1) {
      return reply(route, {
        stop_reason: "tool_use",
        content: [
          { type: "tool_use", id: "t1", name: "set_parameter", input: { name: "thick", value: 4 } },
          { type: "tool_use", id: "t2", name: "add_shape", input: { shape: "box", name: "Plate", size: { x: 60, y: 40, z: "thick" } } },
          {
            type: "tool_use",
            id: "t3",
            name: "add_shape",
            input: { shape: "cylinder", name: "Bolt hole", size: { x: 3.4, y: 3.4, z: 6 }, position: { x: 25, y: 15, z: -1 }, hole: true },
          },
        ],
      });
    }
    if (sent.length === 2)
      return reply(route, { stop_reason: "tool_use", content: [{ type: "tool_use", id: "t4", name: "group", input: { bodies: ["Plate", "Bolt hole"] } }] });
    return reply(route, { stop_reason: "end_turn", content: [{ type: "text", text: "You have a 60 × 40 × 4 mm plate with an M3 hole." }] });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Ask AI" }).click();
  const card = page.getByRole("complementary", { name: "Ask AI" });
  await card.getByRole("textbox", { name: "Key" }).fill("sk-ant-test");
  await card.getByLabel("I'm 18 or older").check();
  await card.getByRole("button", { name: "Save" }).click();

  await card.getByLabel("Describe what to build or change").fill("a 60 by 40 plate, 4 mm thick, with an M3 hole");
  await card.getByRole("button", { name: "Build" }).click();
  await expect(card.getByText("You have a 60 × 40 × 4 mm plate with an M3 hole.")).toBeVisible();
  await expect(bodyRows(page)).toHaveCount(1);
  await expect(page.getByRole("treeitem", { name: /Plate/ })).toBeVisible();

  // The key went to Anthropic, from the page, and nowhere else.
  expect(sent[0]!.headers["x-api-key"]).toBe("sk-ant-test");
  expect(sent[0]!.body.tools.map((t) => t.name)).toContain("add_shape");

  await card.getByRole("button", { name: "Undo this answer" }).click();
  await expect(bodyRows(page)).toHaveCount(0);
});

test.describe("with the welcome card", () => {
  test.use({
    storageState: {
      cookies: [],
      origins: [
        {
          origin: "http://127.0.0.1:4173",
          localStorage: [
            { name: "bettercad.tourDone", value: "1" },
            { name: "bettercad.tips.hidden", value: "1" },
          ],
        },
      ],
    },
  });

  test("Describe it with AI on the welcome card opens Ask AI, and the top bar button puts the card away", async ({ page }) => {
    await page.goto("/");
    const welcome = page.getByRole("dialog", { name: /^Welcome/ });
    await welcome.getByRole("button", { name: "Describe it with AI" }).click();
    await expect(welcome).toHaveCount(0);
    const card = page.getByRole("complementary", { name: "Ask AI" });
    await expect(card.getByRole("form", { name: "Set up Ask AI" })).toBeVisible();
    await card.getByRole("button", { name: "Close Ask AI (Esc)" }).click();
    await page.getByRole("button", { name: "Help" }).click();
    await page.getByRole("menuitem", { name: "Welcome" }).click();
    await expect(welcome).toBeVisible();
    await page.getByRole("button", { name: "Ask AI" }).click();
    await expect(welcome).toHaveCount(0);
    await expect(card).toBeVisible();
  });
});
