import { fireEvent, render, screen, within } from "@testing-library/react";
import { Editor } from "./Editor";

/** Settings and Print settings both open from the account menu. */
function openSettings(name = "Settings") {
  fireEvent.click(screen.getByRole("button", { name: /account and settings/i }));
  fireEvent.click(screen.getByRole("menuitem", { name }));
}

describe("Build volume toggle", () => {
  beforeEach(() => localStorage.clear());
  it("hides the build volume from Settings and Print alike", async () => {
    render(<Editor />);
    openSettings();
    // Settings is a dialog that loads when it first opens.
    const inSettings = await screen.findByRole("checkbox", { name: "Show the build volume" }, { timeout: 4000 });
    expect(inSettings).toBeChecked();
    fireEvent.click(inSettings);
    expect(localStorage.getItem("bettercad.showBed")).toBe("0");
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();

    openSettings("Print settings");
    // The Print panel loads when it first opens, which can take a few seconds on a busy CI runner.
    const inPrint = await screen.findByRole("checkbox", { name: "Show the build volume" }, { timeout: 4000 });
    expect(inPrint).not.toBeChecked();
    fireEvent.click(inPrint);
    openSettings();
    expect(within(await screen.findByRole("dialog", { name: "Settings" })).getByRole("checkbox", { name: "Show the build volume" })).toBeChecked();
  }, 10_000);

  it("toggles the build volume from the view cube's menu", () => {
    render(<Editor />);
    const options = () => fireEvent.click(screen.getByRole("button", { name: "View cube options" }));
    options();
    const item = screen.getByRole("menuitemcheckbox", { name: "Show build volume" });
    expect(item).toHaveAttribute("aria-checked", "true");
    fireEvent.click(item);
    expect(localStorage.getItem("bettercad.showBed")).toBe("0");
    options();
    expect(screen.getByRole("menuitemcheckbox", { name: "Show build volume" })).toHaveAttribute("aria-checked", "false");
  });
});
