import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { build, newDoc, type ModelDoc } from "@bettercad/kernel/document";
import { createStore } from "../state/store";
import { AskAi, answerLabel } from "./AskAi";
import type { AskArgs } from "./providers";

const ask = vi.fn<(provider: string, a: AskArgs) => Promise<void>>();
vi.mock("./providers", async (orig) => ({ ...(await orig<typeof import("./providers")>()), ask: (p: string, a: AskArgs) => ask(p, a) }));

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  ask.mockReset();
});

function setup() {
  const store = createStore<ModelDoc>(newDoc());
  const show = vi.fn();
  const onClose = vi.fn();
  render(
    <AskAi
      getDoc={store.get}
      apply={(fn, label, key) => store.edit(fn, label, key)}
      seal={store.seal}
      undoLabel={store.undoLabel}
      undo={store.undo}
      show={show}
      onClose={onClose}
    />,
  );
  return { store, show, onClose };
}

describe("Ask AI", () => {
  it("asks for a key first, and won't save without the age tick", async () => {
    setup();
    const form = screen.getByRole("form", { name: "Set up Ask AI" });
    expect(form).toHaveTextContent("BetterCad never sees them");
    await userEvent.type(screen.getByLabelText("Key"), "sk-ant-test");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent("18 or older");
    await userEvent.click(screen.getByLabelText("I'm 18 or older"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByLabelText("Describe what to build or change")).toBeInTheDocument();
    expect(sessionStorage.getItem("bettercad.ai.key.anthropic")).toBe("sk-ant-test");
    expect(localStorage.getItem("bettercad.ai.key.anthropic")).toBeNull();
  });

  it("builds from a description as one undo step, then offers to undo it", async () => {
    localStorage.setItem("bettercad.ai.adult", "1");
    sessionStorage.setItem("bettercad.ai.key.anthropic", "sk-ant-test");
    ask.mockImplementation(async (_p, a) => {
      expect(a.text).toMatch(/No bodies yet[\s\S]*two blocks/);
      a.onTool("add_shape", { shape: "box", name: "Block A" });
      a.onTool("add_shape", { shape: "box", name: "Block B", position: { x: 30, y: 0, z: 0 } });
      a.onTool("add_shape", { shape: "teapot" });
      a.onText("You have two blocks.");
    });
    const { store, show } = setup();
    await userEvent.type(screen.getByLabelText("Describe what to build or change"), "two blocks{Enter}");
    expect(await screen.findByText("You have two blocks.")).toBeInTheDocument();
    expect(screen.getByText(/Added Block A/)).toBeInTheDocument();
    expect(screen.getByText(/Pick a shape/)).toBeInTheDocument();
    expect(build(store.get()).parts.map((p) => p.name)).toEqual(["Block A", "Block B"]);
    expect(store.undoLabel()).toBe(answerLabel("two blocks"));
    expect(show).toHaveBeenCalledWith(build(store.get()).parts.map((p) => p.id));
    await userEvent.click(screen.getByRole("button", { name: "Undo this answer" }));
    expect(store.get().features).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Undo this answer" })).toBeNull();
  });

  it("shows what went wrong in plain words", async () => {
    localStorage.setItem("bettercad.ai.adult", "1");
    sessionStorage.setItem("bettercad.ai.key.anthropic", "sk-ant-test");
    ask.mockRejectedValue(new Error("Claude didn't accept the key. Check it in Ask AI settings."));
    setup();
    await userEvent.type(screen.getByLabelText("Describe what to build or change"), "a box");
    await userEvent.click(screen.getByRole("button", { name: "Build" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("didn't accept the key"));
  });

  it("labels an answer by its question", () => {
    expect(answerLabel("  a plate   with holes ")).toBe("Ask AI: a plate with holes");
    expect(answerLabel("x".repeat(60))).toBe(`Ask AI: ${"x".repeat(40)}…`);
  });
});
