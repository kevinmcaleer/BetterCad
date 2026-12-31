import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { build, newDoc, type ModelDoc } from "@bettercad/kernel/document";
import { createStore } from "../state/store";
import { AskAi, answerLabel, wantsBoard } from "./AskAi";
import { AiError, type AskArgs } from "./providers";

const ask = vi.fn<(provider: string, a: AskArgs) => Promise<void>>();
// The parts library, read from disk: the page would fetch it.
vi.mock("../electronics/starter", async () => {
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const pack = JSON.parse(readFileSync(join(__dirname, "../../../packages/electronics/library/starter.json"), "utf8"));
  return { loadStarter: async () => pack };
});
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

  it("reopens the setup when the AI turns the key down", async () => {
    localStorage.setItem("bettercad.ai.adult", "1");
    sessionStorage.setItem("bettercad.ai.key.anthropic", "sk-ant-test");
    ask.mockRejectedValue(Object.assign(new AiError("Claude didn't accept the key (invalid x-api-key). Paste it again."), { key: true }));
    setup();
    await userEvent.type(screen.getByLabelText("Describe what to build or change"), "a box{Enter}");
    const form = await screen.findByRole("form", { name: "Set up Ask AI" });
    expect(form).toHaveTextContent("invalid x-api-key");
  });

  it("won't use a key that can't be this AI's, such as a password the browser filled in", async () => {
    localStorage.setItem("bettercad.ai.adult", "1");
    sessionStorage.setItem("bettercad.ai.key.anthropic", "hunter22");
    setup();
    await userEvent.type(screen.getByLabelText("Describe what to build or change"), "a box{Enter}");
    expect(await screen.findByRole("form", { name: "Set up Ask AI" })).toHaveTextContent("they start with sk-ant-");
    expect(ask).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText("Key"), "my password");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("alert")).toHaveTextContent("keys have no spaces");
  });

  it("keeps building when put away, with a small card to show or stop it", async () => {
    localStorage.setItem("bettercad.ai.adult", "1");
    sessionStorage.setItem("bettercad.ai.key.anthropic", "sk-ant-test");
    let signal: AbortSignal | undefined;
    ask.mockImplementation((_p, a) => {
      signal = a.signal;
      return new Promise((_ok, fail) => a.signal?.addEventListener("abort", () => fail(new DOMException("Stopped", "AbortError"))));
    });
    const store = createStore<ModelDoc>(newDoc());
    const onBusy = vi.fn();
    const onShow = vi.fn();
    const say = vi.fn();
    const props = {
      getDoc: store.get,
      apply: (fn: (d: ModelDoc) => ModelDoc, label: string, key: string) => store.edit(fn, label, key),
      seal: store.seal,
      undoLabel: store.undoLabel,
      undo: store.undo,
      show: vi.fn(),
      onClose: vi.fn(),
      onBusy,
      onShow,
      say,
    };
    const { rerender } = render(<AskAi {...props} />);
    await userEvent.type(screen.getByLabelText("Describe what to build or change"), "a box{Enter}");
    await waitFor(() => expect(onBusy).toHaveBeenLastCalledWith(true));
    rerender(<AskAi {...props} hidden />);
    expect(screen.queryByRole("complementary", { name: "Ask AI" })).toBeNull();
    const working = screen.getByRole("status", { name: "Ask AI is building" });
    await userEvent.click(within(working).getByRole("button", { name: "Show" }));
    expect(onShow).toHaveBeenCalled();
    await userEvent.click(within(working).getByRole("button", { name: "Stop" }));
    expect(signal?.aborted).toBe(true);
    await waitFor(() => expect(onBusy).toHaveBeenLastCalledWith(false));
    expect(say).toHaveBeenCalledWith("Ask AI stopped.");
    expect(screen.queryByRole("status", { name: "Ask AI is building" })).toBeNull();
  });

  it("opens on the chat, not the settings, when shown again", async () => {
    localStorage.setItem("bettercad.ai.adult", "1");
    sessionStorage.setItem("bettercad.ai.key.anthropic", "sk-ant-test");
    const store = createStore<ModelDoc>(newDoc());
    const props = {
      getDoc: store.get,
      apply: (fn: (d: ModelDoc) => ModelDoc, label: string, key: string) => store.edit(fn, label, key),
      seal: store.seal,
      undoLabel: store.undoLabel,
      undo: store.undo,
      show: vi.fn(),
      onClose: vi.fn(),
    };
    const { rerender } = render(<AskAi {...props} />);
    await userEvent.click(screen.getByRole("button", { name: "Ask AI settings" }));
    expect(screen.getByRole("form", { name: "Set up Ask AI" })).toBeInTheDocument();
    rerender(<AskAi {...props} hidden />);
    rerender(<AskAi {...props} />);
    expect(screen.queryByRole("form", { name: "Set up Ask AI" })).toBeNull();
    expect(screen.getByLabelText("Describe what to build or change")).toBeInTheDocument();
  });

  it("asks before Jigsaw uses a key saved for BetterCad, and remembers a yes (#1096)", async () => {
    localStorage.setItem("bettercad.ai.adult", "1");
    localStorage.setItem("bettercad.ai.key.anthropic", "sk-ant-test");
    localStorage.setItem("bettercad.ai.remember", "1");
    const store = createStore<ModelDoc>(newDoc());
    const props = {
      getDoc: store.get,
      apply: (fn: (d: ModelDoc) => ModelDoc, label: string, key: string) => store.edit(fn, label, key),
      seal: store.seal,
      undoLabel: store.undoLabel,
      undo: store.undo,
      show: vi.fn(),
      onClose: vi.fn(),
    };
    // BetterCad itself never asks.
    const own = render(<AskAi {...props} />);
    expect(screen.queryByRole("group", { name: "Use your saved AI key in Jigsaw" })).toBeNull();
    own.unmount();
    const first = render(<AskAi {...props} guest="Jigsaw" />);
    const ask = screen.getByRole("group", { name: "Use your saved AI key in Jigsaw" });
    expect(ask).toHaveTextContent("You saved an AI key for BetterCad.");
    // Nothing to type into until you say yes; Not now closes Ask AI and uses nothing.
    expect(screen.queryByRole("textbox")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(props.onClose).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Use my saved key" }));
    expect(screen.queryByRole("group", { name: "Use your saved AI key in Jigsaw" })).toBeNull();
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    first.unmount();
    // The yes is remembered on this device.
    render(<AskAi {...props} guest="Jigsaw" />);
    expect(screen.queryByRole("group", { name: "Use your saved AI key in Jigsaw" })).toBeNull();
  });

  it("remembers a no from Jigsaw, and lets you change your mind (#1096)", async () => {
    localStorage.setItem("bettercad.ai.adult", "1");
    localStorage.setItem("bettercad.ai.key.anthropic", "sk-ant-test");
    localStorage.setItem("bettercad.ai.remember", "1");
    const store = createStore<ModelDoc>(newDoc());
    const props = {
      guest: "Jigsaw",
      getDoc: store.get,
      apply: (fn: (d: ModelDoc) => ModelDoc, label: string, key: string) => store.edit(fn, label, key),
      seal: store.seal,
      undoLabel: store.undoLabel,
      undo: store.undo,
      show: vi.fn(),
      onClose: vi.fn(),
    };
    const first = render(<AskAi {...props} />);
    await userEvent.click(screen.getByRole("button", { name: "Never in Jigsaw" }));
    expect(props.onClose).toHaveBeenCalled();
    first.unmount();
    // Next time it does not ask again, and it still uses nothing.
    render(<AskAi {...props} />);
    const off = screen.getByRole("group", { name: "Use your saved AI key in Jigsaw" });
    expect(off).toHaveTextContent("You chose not to use your saved AI key in Jigsaw. You can change that here, or in Settings.");
    expect(screen.queryByRole("button", { name: "Never in Jigsaw" })).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Use my saved key" }));
    expect(screen.getByRole("textbox")).toBeInTheDocument();
    expect(localStorage.getItem("bettercad.ai.guest.jigsaw")).toBe("yes");
  });

  it("does not ask about a key you set up in Jigsaw itself (#1096)", async () => {
    const store = createStore<ModelDoc>(newDoc());
    render(
      <AskAi
        guest="Jigsaw"
        getDoc={store.get}
        apply={(fn, label, key) => store.edit(fn, label, key)}
        seal={store.seal}
        undoLabel={store.undoLabel}
        undo={store.undo}
        show={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole("form", { name: "Set up Ask AI" })).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Use your saved AI key in Jigsaw" })).toBeNull();
  });

  it("opens on the chat once a key is set elsewhere, such as in Settings", () => {
    const store = createStore<ModelDoc>(newDoc());
    const props = {
      getDoc: store.get,
      apply: (fn: (d: ModelDoc) => ModelDoc, label: string, key: string) => store.edit(fn, label, key),
      seal: store.seal,
      undoLabel: store.undoLabel,
      undo: store.undo,
      show: vi.fn(),
      onClose: vi.fn(),
    };
    const { rerender } = render(<AskAi {...props} />);
    expect(screen.getByRole("form", { name: "Set up Ask AI" })).toBeInTheDocument();
    rerender(<AskAi {...props} hidden />);
    localStorage.setItem("bettercad.ai.adult", "1");
    localStorage.setItem("bettercad.ai.key.anthropic", "sk-ant-test");
    rerender(<AskAi {...props} />);
    expect(screen.getByLabelText("Describe what to build or change")).toBeInTheDocument();
  });

  it("shows the AI's plan and ticks it off as it builds", async () => {
    localStorage.setItem("bettercad.ai.adult", "1");
    sessionStorage.setItem("bettercad.ai.key.anthropic", "sk-ant-test");
    let release: () => void = () => {};
    ask.mockImplementation(async (_p, a) => {
      a.onRound?.(0);
      a.onTool("plan", { steps: ["Add the base", "Add the lid"] });
      a.onTool("add_shape", { shape: "box", name: "Base" });
      a.onTool("plan", { done: [1] });
      a.onRound?.(1);
      await new Promise<void>((ok) => (release = ok));
      a.onTool("add_shape", { shape: "box", name: "Lid", position: { x: 0, y: 0, z: 20 } });
      a.onTool("plan", { done: [2] });
      a.onText("Made a base and a lid.");
    });
    setup();
    await userEvent.type(screen.getByLabelText("Describe what to build or change"), "a box with a lid{Enter}");
    const plan = await screen.findByRole("list", { name: "Plan" });
    expect(
      within(plan)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual(["Add the base", "Add the lid"]);
    expect(within(plan).getByText("Add the lid").closest("li")).toHaveAttribute("aria-current", "step");
    expect(screen.getByText(/Step 2 of 2: Add the lid\. Thinking… \d+ s/)).toBeInTheDocument();
    expect(screen.getByText("Plan, 1 of 2 done")).toBeInTheDocument();
    release();
    expect(await screen.findByText("Made a base and a lid.")).toBeInTheDocument();
    expect(screen.getByText("Plan, 2 of 2 done")).toBeInTheDocument();
    expect(screen.queryByText(/Thinking…/)).toBeNull();
  });

  it("starts a new conversation and keeps the model", async () => {
    localStorage.setItem("bettercad.ai.adult", "1");
    sessionStorage.setItem("bettercad.ai.key.anthropic", "sk-ant-test");
    ask.mockImplementation(async (_p, a) => {
      a.onTool("add_shape", { shape: "box", name: "Base" });
      a.onText("Made a base.");
    });
    const { store } = setup();
    await userEvent.type(screen.getByLabelText("Describe what to build or change"), "a base{Enter}");
    await screen.findByText("Made a base.");
    await userEvent.click(screen.getByRole("button", { name: /New conversation/ }));
    expect(screen.queryByText("Made a base.")).toBeNull();
    expect(build(store.get()).parts).toHaveLength(1);
  });

  it("takes a circuit board the AI hands over from Model to Electronics, starting from the schematic", async () => {
    localStorage.setItem("bettercad.ai.adult", "1");
    sessionStorage.setItem("bettercad.ai.key.anthropic", "sk-ant-test");
    const calls: AskArgs[] = [];
    ask.mockImplementation(async (_p, a) => {
      calls.push(a);
      if (calls.length > 1) return a.onText("Here is the plan.");
      await a.onTool("open_electronics", {});
      // The next request goes out with the stopped signal, as the real loop's fetch would.
      await a.onTool("add_shape", { shape: "box", name: "PCB" });
      if (a.signal.aborted) throw new AiError("Stopped.");
    });
    const store = createStore<ModelDoc>(newDoc());
    const onView = vi.fn();
    render(
      <AskAi
        getDoc={store.get}
        apply={(fn, label, key) => store.edit(fn, label, key)}
        seal={store.seal}
        undoLabel={store.undoLabel}
        undo={store.undo}
        show={vi.fn()}
        onClose={vi.fn()}
        workspace="model"
        onView={onView}
      />,
    );
    await userEvent.type(screen.getByLabelText("Describe what to build or change"), "a robot controller with an RP2350{Enter}");
    expect(await screen.findByText("Here is the plan.")).toBeInTheDocument();
    expect(onView.mock.calls).toEqual([["schematic"]]);
    expect(calls).toHaveLength(2);
    expect(calls[0].tools).toBeUndefined();
    expect(calls[1].tools?.some((t) => t.name === "list_blocks")).toBe(true);
    expect(calls[1].text).toMatch(/^The schematic now:[\s\S]*a robot controller with an RP2350$/);
    expect(calls[1].history).toEqual([]);
    expect(screen.getByText(/starts from its schematic/)).toBeInTheDocument();
    expect(screen.queryByText(/Stopped/)).toBeNull();
    // No box was built for the board.
    expect(store.get().features).toHaveLength(0);
  });

  it("sends a board asked for in Model straight to the schematic, then shows the board once pushed", async () => {
    localStorage.setItem("bettercad.ai.adult", "1");
    sessionStorage.setItem("bettercad.ai.key.anthropic", "sk-ant-test");
    const calls: AskArgs[] = [];
    const onView = vi.fn();
    ask.mockImplementation(async (_p, a) => {
      calls.push(a);
      expect(onView.mock.calls).toEqual([["schematic"]]);
      await a.onTool("start_board", { standard: "arduino-uno-shield" });
      await a.onTool("mark_unused_pins", { part: "A1" });
      const pushed = await a.onTool("push_to_board", {});
      expect(pushed.error, pushed.result).toBeFalsy();
      expect(onView.mock.calls.at(-1)).toEqual(["pcb"]);
      a.onText("Your board is laid out.");
    });
    const store = createStore<ModelDoc>(newDoc());
    const show = vi.fn();
    render(
      <AskAi
        getDoc={store.get}
        apply={(fn, label, key) => store.edit(fn, label, key)}
        seal={store.seal}
        undoLabel={store.undoLabel}
        undo={store.undo}
        show={show}
        onClose={vi.fn()}
        workspace="model"
        onView={onView}
      />,
    );
    await userEvent.type(screen.getByLabelText("Describe what to build or change"), "Design a PCB for my robot{Enter}");
    expect(await screen.findByText("Your board is laid out.")).toBeInTheDocument();
    // Straight to the circuit tools: no round with the model's tools first.
    expect(calls).toHaveLength(1);
    expect(calls[0].tools?.some((t) => t.name === "push_to_board")).toBe(true);
    expect(screen.getByText(/starts from its schematic/)).toBeInTheDocument();
  });

  it("shows every part's reason, the request ticked off and a second opinion from a fresh conversation", async () => {
    localStorage.setItem("bettercad.ai.adult", "1");
    sessionStorage.setItem("bettercad.ai.key.anthropic", "sk-ant-test");
    const calls: AskArgs[] = [];
    ask.mockImplementation(async (_p, a) => {
      calls.push(a);
      // The second reader: a fresh conversation with its own tool, handing back what it found.
      if (a.tools?.[0]?.name === "report") {
        expect(a.history).toEqual([]);
        await a.onTool("report", { does: "A Pico with a battery socket.", missing: ["No motors."], concerns: [] });
        return;
      }
      await a.onTool("place_module", { module: "pico" });
      await a.onTool("place_block", { block: "jst-zh-battery" });
      await a.onTool("explain_parts", {});
      await a.onTool("tick_off", {
        request: "A Pico robot with two motors",
        needs: [
          { need: "Runs from a LiPo", parts: ["BAT1"] },
          { need: "Two motors", parts: [] },
        ],
      });
      const second = await a.onTool("second_opinion", {});
      expect(second.result).toMatch(/Missing:\n- No motors\./);
      a.onText("Motors are still to add.");
    });
    const store = createStore<ModelDoc>(newDoc());
    render(
      <AskAi
        getDoc={store.get}
        apply={(fn, label, key) => store.edit(fn, label, key)}
        seal={store.seal}
        undoLabel={store.undoLabel}
        undo={store.undo}
        show={vi.fn()}
        onClose={vi.fn()}
        workspace="electronics"
      />,
    );
    await userEvent.type(screen.getByLabelText("Describe what to build or change"), "A Pico robot with two motors{Enter}");
    expect(await screen.findByText("Motors are still to add.")).toBeInTheDocument();
    expect(calls).toHaveLength(2);
    expect(screen.getByText(/What each part is for, 2 parts/)).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Parts" })).getByText(/The microcontroller: runs your program/)).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Design checks" })).getByText(/plugged in backwards/)).toBeInTheDocument();
    const request = screen.getByRole("list", { name: "Your request" });
    expect(within(request).getByText(/Runs from a LiPo/)).toHaveTextContent("Runs from a LiPo: BAT1");
    expect(within(request).getByText(/Two motors/)).toHaveTextContent("nothing delivers this yet");
    expect(screen.getByText("A Pico with a battery socket.")).toBeInTheDocument();
    expect(within(screen.getByRole("list", { name: "Second opinion" })).getByText("Missing: No motors.")).toBeInTheDocument();
    expect(store.get().electronics?.brief?.review?.missing).toEqual(["No motors."]);
  });

  it("tells a circuit board from a printed part that holds one", () => {
    for (const q of [
      "Design a PCB for my robot",
      "an RP2350 circuit board with two motor drivers",
      "a Raspberry Pi HAT with a servo driver",
      "draw the schematic for an LED",
      "a PCB with M3 mounting holes",
    ])
      expect(wantsBoard(q), q).toBe(true);
    for (const q of ["a case for my PCB", "a mount for a circuit board", "an enclosure for my Arduino shield", "a phone stand", "a robot chassis"])
      expect(wantsBoard(q), q).toBe(false);
  });

  it("labels an answer by its question", () => {
    expect(answerLabel("  a plate   with holes ")).toBe("Ask AI: a plate with holes");
    expect(answerLabel("x".repeat(60))).toBe(`Ask AI: ${"x".repeat(40)}…`);
  });
});

describe("Ask AI keys saved to the account", () => {
  function withAccount(keys: Record<string, { key: string; modified: string }> = {}) {
    const account = {
      aiKeys: vi.fn(async () => ({ keys })),
      saveAiKey: vi.fn(async () => ({})),
      deleteAiKey: vi.fn(async () => ({})),
    };
    const store = createStore<ModelDoc>(newDoc());
    render(
      <AskAi
        getDoc={store.get}
        apply={(fn, label, key) => store.edit(fn, label, key)}
        seal={store.seal}
        undoLabel={store.undoLabel}
        undo={store.undo}
        show={vi.fn()}
        onClose={vi.fn()}
        account={account}
      />,
    );
    return account;
  }

  it("loads a key saved to the account, for this tab only", async () => {
    localStorage.setItem("bettercad.ai.adult", "1");
    withAccount({ anthropic: { key: "sk-ant-saved", modified: "2026-12-07" } });
    expect(await screen.findByLabelText("Describe what to build or change")).toBeInTheDocument();
    expect(sessionStorage.getItem("bettercad.ai.key.anthropic")).toBe("sk-ant-saved");
    expect(localStorage.getItem("bettercad.ai.key.anthropic")).toBeNull();
  });

  it("saves the key to the account when you're signed in", async () => {
    const account = withAccount();
    await waitFor(() => expect(account.aiKeys).toHaveBeenCalled());
    await userEvent.type(screen.getByLabelText("Key"), "sk-ant-test");
    expect(screen.getByLabelText(/Save it to my kevsrobots account/)).toBeChecked();
    await userEvent.click(screen.getByLabelText("I'm 18 or older"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByLabelText("Describe what to build or change");
    expect(account.saveAiKey).toHaveBeenCalledWith("anthropic", "sk-ant-test");
  });

  it("doesn't send the key anywhere when you untick it", async () => {
    const account = withAccount();
    await waitFor(() => expect(account.aiKeys).toHaveBeenCalled());
    await userEvent.type(screen.getByLabelText("Key"), "sk-ant-test");
    await userEvent.click(screen.getByLabelText(/Save it to my kevsrobots account/));
    await userEvent.click(screen.getByLabelText("I'm 18 or older"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByLabelText("Describe what to build or change");
    expect(account.saveAiKey).not.toHaveBeenCalled();
    expect(account.deleteAiKey).not.toHaveBeenCalled();
  });

  it("Forget key removes it from the account too", async () => {
    const account = withAccount({ anthropic: { key: "sk-ant-saved", modified: "2026-12-07" } });
    expect(await screen.findByLabelText(/Save it to my kevsrobots account/)).toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Forget key" }));
    await waitFor(() => expect(account.deleteAiKey).toHaveBeenCalledWith("anthropic"));
    expect(sessionStorage.getItem("bettercad.ai.key.anthropic")).toBeNull();
  });
});
