import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Reply, replyBlocks } from "./Reply";

const SAID = `Your board is laid out.

**What the board check found**
- **Not routed:** the motor driver signals.
- **Labels:** a few names sit over pads.

1. Move the capacitors.
2. Run the check again with \`Check\`.`;

describe("replyBlocks", () => {
  it("reads paragraphs, bold headings and lists", () => {
    expect(replyBlocks(SAID)).toEqual([
      { kind: "p", text: "Your board is laid out." },
      { kind: "h", text: "What the board check found" },
      { kind: "ul", items: ["**Not routed:** the motor driver signals.", "**Labels:** a few names sit over pads."] },
      { kind: "ol", items: ["Move the capacitors.", "Run the check again with `Check`."] },
    ]);
  });

  it("reads # headings and carries indented lines onto their list item", () => {
    expect(replyBlocks("## Next\n- one\n  more\n* two")).toEqual([
      { kind: "h", text: "Next" },
      { kind: "ul", items: ["one more", "two"] },
    ]);
  });
});

describe("Reply", () => {
  it("shows formatting instead of raw marks", () => {
    const { container } = render(<Reply text={SAID} />);
    expect(container.textContent).not.toMatch(/\*\*|`|^- /m);
    expect(screen.getByText("What the board check found").tagName).toBe("STRONG");
    const [bullets, steps] = screen.getAllByRole("list");
    expect(within(bullets!).getAllByRole("listitem")).toHaveLength(2);
    expect(within(bullets!).getByText("Not routed:").tagName).toBe("STRONG");
    expect(steps!.tagName).toBe("OL");
    expect(screen.getByText("Check").tagName).toBe("CODE");
  });

  it("keeps stars that aren't formatting", () => {
    const { container } = render(<Reply text="A 2 * 3 mm slot, and *this* word." />);
    expect(container.textContent).toBe("A 2 * 3 mm slot, and this word.");
    expect(screen.getByText("this").tagName).toBe("EM");
  });
});
