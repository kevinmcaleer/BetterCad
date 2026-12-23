import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ShaderMaterial, Vector3 } from "three";
import { ZebraTool } from "./ZebraTool";

const last = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)![0] as ShaderMaterial | null;

describe("ZebraTool", () => {
  it("hands the view a striped skin and takes it off when it closes", () => {
    const onSkin = vi.fn();
    const { unmount } = render(<ZebraTool onSkin={onSkin} onClose={() => {}} />);
    const skin = last(onSkin)!;
    expect(skin.uniforms.width!.value).toBe(10);
    expect((skin.uniforms.axis!.value as Vector3).toArray()).toEqual([0, 0, 1]);
    expect(skin.uniforms.fixedOn!.value).toBe(false);
    expect(screen.getByRole("status")).toHaveTextContent("Turn the view and watch the stripes slide.");
    unmount();
    expect(last(onSkin)).toBeNull();
  });

  it("changes the axis, the stripe width and the pattern", () => {
    const onSkin = vi.fn();
    render(<ZebraTool onSkin={onSkin} onClose={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "X" }));
    expect((last(onSkin)!.uniforms.axis!.value as Vector3).toArray()).toEqual([1, 0, 0]);
    const width = screen.getByRole("textbox", { name: /Stripe width/ });
    fireEvent.change(width, { target: { value: "20" } });
    fireEvent.keyDown(width, { key: "Enter" });
    expect(last(onSkin)!.uniforms.width!.value).toBe(20);
    fireEvent.click(screen.getByRole("button", { name: "Fixed" }));
    expect(last(onSkin)!.uniforms.fixedOn!.value).toBe(true);
    expect(screen.getByRole("status")).toHaveTextContent("The stripes are fixed to the model.");
  });

  it("closes from its panel", () => {
    const onClose = vi.fn();
    render(<ZebraTool onSkin={() => {}} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });
});
