import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ORIENT_WEIGHTS } from "../state/document";
import { SettingsDialog, type SettingsDialogProps } from "./SettingsDialog";

function setup(over: Partial<SettingsDialogProps> = {}) {
  const p: SettingsDialogProps = {
    onClose: vi.fn(),
    theme: "light",
    onTheme: vi.fn(),
    timelineShown: true,
    onTimelineShown: vi.fn(),
    bedShown: true,
    onBedShown: vi.fn(),
    orientWeights: ORIENT_WEIGHTS,
    onOrientWeights: vi.fn(),
    account: null,
    canSignIn: true,
    ...over,
  };
  render(<SettingsDialog {...p} />);
  return p;
}

const account = (keys: Record<string, { key: string; modified: string }> = {}) => ({
  aiKeys: vi.fn(async () => ({ keys })),
  saveAiKey: vi.fn(async () => ({})),
  deleteAiKey: vi.fn(async () => ({})),
});

describe("Settings dialog", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("opens over the view and closes with Done", async () => {
    const p = setup();
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(p.onClose).toHaveBeenCalled();
  });

  it("sets the Ask AI key, and asks you to sign in to keep it with your account", async () => {
    setup();
    await userEvent.type(await screen.findByLabelText("Key"), "sk-ant-test");
    await userEvent.click(screen.getByLabelText("I'm 18 or older"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Saved.");
    expect(sessionStorage.getItem("bettercad.ai.key.anthropic")).toBe("sk-ant-test");
    expect(screen.getByText(/Sign in to keep the key with your kevsrobots account/)).toBeInTheDocument();
    // Signed out, only the browser's two places are offered (#1096).
    expect(screen.queryByLabelText(/Save it to my kevsrobots account/)).toBeNull();
  });

  it("has a switch for whether Jigsaw can use the key, once there is one (#1096)", async () => {
    setup();
    await screen.findByLabelText("Key");
    expect(screen.queryByLabelText("Jigsaw can use this key")).toBeNull();
    await userEvent.type(screen.getByLabelText("Key"), "sk-ant-test");
    await userEvent.click(screen.getByLabelText("I'm 18 or older"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const jigsaw = await screen.findByLabelText("Jigsaw can use this key");
    expect(jigsaw).not.toBeChecked();
    await userEvent.click(jigsaw);
    expect(localStorage.getItem("bettercad.ai.guest.jigsaw")).toBe("yes");
    await userEvent.click(jigsaw);
    expect(localStorage.getItem("bettercad.ai.guest.jigsaw")).toBe("no");
  });

  it("saves the key to your kevsrobots account when you're signed in", async () => {
    const a = account();
    setup({ account: a });
    await waitFor(() => expect(a.aiKeys).toHaveBeenCalled());
    await userEvent.type(await screen.findByLabelText("Key"), "sk-ant-test");
    expect(screen.getByLabelText(/Save it to my kevsrobots account/)).toBeChecked();
    await userEvent.click(screen.getByLabelText("I'm 18 or older"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(a.saveAiKey).toHaveBeenCalledWith("anthropic", "sk-ant-test"));
  });

  it("shows a key already in your account", async () => {
    const a = account({ anthropic: { key: "sk-ant-saved", modified: "2026-12-07" } });
    setup({ account: a });
    expect(await screen.findByPlaceholderText(/Key saved/)).toBeInTheDocument();
    expect(sessionStorage.getItem("bettercad.ai.key.anthropic")).toBe("sk-ant-saved");
    expect(screen.queryByText(/Sign in to keep the key/)).toBeNull();
  });
});
