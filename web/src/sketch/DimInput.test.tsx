import { act, fireEvent, render, screen } from "@testing-library/react";
import { createRef, type MutableRefObject } from "react";
import { DimInput } from "./SketchUI";

describe("DimInput, a clicked size's name put in while typing", () => {
  it("leaves the caret where typing has taken it, if keys land before the caret is set", () => {
    vi.useFakeTimers();
    try {
      const insert = createRef() as MutableRefObject<((name: string) => void) | null>;
      render(<DimInput x={0} y={0} label="Size in mm" value="20" onDone={() => {}} insert={insert} />);
      act(() => void vi.runAllTimers());
      const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Size in mm" });
      input.setSelectionRange(0, 2);
      act(() => insert.current!("d1"));
      expect(input).toHaveValue("d1");
      // Three keys arrive before the timer that sets the caret after the name.
      fireEvent.change(input, { target: { value: "d1 / " } });
      input.setSelectionRange(5, 5);
      act(() => void vi.runAllTimers());
      expect(input.selectionStart).toBe(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it("puts the caret after the name when nothing more was typed", () => {
    vi.useFakeTimers();
    try {
      const insert = createRef() as MutableRefObject<((name: string) => void) | null>;
      render(<DimInput x={0} y={0} label="Size in mm" value="20 + 1" onDone={() => {}} insert={insert} />);
      act(() => void vi.runAllTimers());
      const input = screen.getByRole<HTMLInputElement>("textbox", { name: "Size in mm" });
      input.setSelectionRange(0, 2);
      act(() => insert.current!("d1"));
      act(() => void vi.runAllTimers());
      expect(input).toHaveValue("d1 + 1");
      expect(input.selectionStart).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
