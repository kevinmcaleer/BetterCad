import { act, render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Api } from "../cloud/api";
import { NOTES } from "../whatsnew/notes";
import { WELCOME_KEY, useWelcome } from "./useWelcome";
import { Welcome, shortDay, summary, type WelcomeProps } from "./Welcome";

afterEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

function props(over: Partial<WelcomeProps> = {}): WelcomeProps {
  return {
    onShape: vi.fn(),
    onSketch: vi.fn(),
    onOpen: vi.fn(),
    onSample: vi.fn(),
    onTour: vi.fn(),
    onClose: vi.fn(),
    onAllUpdates: vi.fn(),
    onMyModels: vi.fn(),
    recent: [],
    onOpenRecent: vi.fn(),
    api: null,
    signedIn: false,
    onOpenCloud: vi.fn(),
    onOpenShared: vi.fn(),
    fresh: [],
    off: false,
    onOff: vi.fn(),
    stage: "alpha",
    ...over,
  };
}

describe("Welcome", () => {
  it("offers a first part, the starting points and samples on a first visit", async () => {
    const p = props({ fresh: [NOTES[0]!.id] });
    render(<Welcome {...p} />);
    const card = screen.getByRole("dialog", { name: "Welcome to BetterCad" });
    await userEvent.click(within(card).getByRole("button", { name: /Make your first part/ }));
    expect(p.onTour).toHaveBeenCalled();
    await userEvent.click(within(card).getByRole("button", { name: "Sketch" }));
    expect(p.onSketch).toHaveBeenCalled();
    await userEvent.click(within(card).getByRole("button", { name: "Open the bracket sample" }));
    expect(p.onSample).toHaveBeenCalledWith("bracket");
    // No community projects yet: more samples instead.
    const more = within(card).getByRole("region", { name: "More to explore" });
    await userEvent.click(within(more).getByRole("button", { name: "Open the pico servo board sample" }));
    expect(p.onSample).toHaveBeenCalledWith("pico-servo-board");
    const news = within(card).getByRole("region", { name: "What's new" });
    expect(within(news).getAllByRole("listitem")).toHaveLength(Math.min(4, NOTES.length));
    expect(within(news).getAllByText("New")).toHaveLength(1);
    expect(card).toHaveTextContent("BetterCad is in alpha");
  });

  it("offers Describe it with AI when Ask AI is there", async () => {
    const onDescribe = vi.fn();
    const { unmount } = render(<Welcome {...props()} />);
    expect(screen.queryByRole("button", { name: "Describe it with AI" })).toBeNull();
    unmount();
    render(<Welcome {...props({ onDescribe })} />);
    await userEvent.click(screen.getByRole("button", { name: "Describe it with AI" }));
    expect(onDescribe).toHaveBeenCalled();
  });

  it("offers Build a circuit board, which starts the guided path", async () => {
    const onBoard = vi.fn();
    const { unmount } = render(<Welcome {...props()} />);
    expect(screen.queryByRole("button", { name: "Build a circuit board" })).toBeNull();
    unmount();
    render(<Welcome {...props({ onBoard })} />);
    await userEvent.click(screen.getByRole("button", { name: "Build a circuit board" }));
    expect(onBoard).toHaveBeenCalled();
  });

  it("puts your recent models first when you come back", async () => {
    const p = props({ recent: [{ id: "r1", name: "Rover chassis", date: Date.now() - 2 * 3600_000 } as WelcomeProps["recent"][number]] });
    render(<Welcome {...p} />);
    const card = screen.getByRole("dialog", { name: "Welcome back" });
    expect(within(card).queryByRole("button", { name: /Make your first part/ })).toBeNull();
    await userEvent.click(within(card).getByRole("button", { name: "Open Rover chassis" }));
    expect(p.onOpenRecent).toHaveBeenCalledWith("r1");
  });

  it("shows community projects when there are some", async () => {
    const api = {
      community: vi.fn().mockResolvedValue({ projects: [{ id: "m1", name: "Rover base", maker: "Ana", token: "tok1", thumbnail: null }] }),
      url: (p: string) => p,
    } as unknown as Api;
    const p = props({ api });
    render(<Welcome {...p} />);
    const button = await screen.findByRole("button", { name: "Open Rover base by Ana" });
    expect(screen.getByRole("region", { name: "From the community" })).toBeInTheDocument();
    await userEvent.click(button);
    expect(p.onOpenShared).toHaveBeenCalledWith("tok1");
  });

  it("closes with Esc and the tick turns it off", async () => {
    const p = props();
    render(<Welcome {...p} />);
    await userEvent.click(screen.getByRole("checkbox", { name: "Show when BetterCad opens" }));
    expect(p.onOff).toHaveBeenCalledWith(true);
    await userEvent.keyboard("{Escape}");
    expect(p.onClose).toHaveBeenCalled();
  });
});

describe("note lines", () => {
  it("dates notes short and drops their formatting", () => {
    expect(shortDay("2026-12-05")).toBe("5 Dec");
    expect(summary({ id: "x", date: "2026-12-05", title: "T", body: "Use **Sit on floor** in `the menu`.\n\nMore." })).toBe("Use Sit on floor in the menu.");
  });
});

describe("useWelcome", () => {
  it("shows a moment after the model is empty, and stays closed until the model has had steps", () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook(({ empty, steps }) => useWelcome(empty, steps, 100), { initialProps: { empty: true, steps: false } });
    expect(result.current.open).toBe(false);
    act(() => vi.advanceTimersByTime(150));
    expect(result.current.open).toBe(true);
    act(() => result.current.close());
    expect(result.current.open).toBe(false);
    rerender({ empty: false, steps: true });
    rerender({ empty: true, steps: false });
    act(() => vi.advanceTimersByTime(150));
    expect(result.current.open).toBe(true);
  });

  it("stays away when turned off, but Help → Welcome still opens it", () => {
    localStorage.setItem(WELCOME_KEY, "1");
    vi.useFakeTimers();
    const { result } = renderHook(() => useWelcome(true, false, 100));
    act(() => vi.advanceTimersByTime(150));
    expect(result.current.open).toBe(false);
    act(() => result.current.show());
    expect(result.current.open).toBe(true);
    act(() => result.current.setOff(false));
    expect(localStorage.getItem(WELCOME_KEY)).toBeNull();
    expect(result.current.off).toBe(false);
  });

  it("stays open when you untick the box, until you close it", () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useWelcome(true, false, 100));
    act(() => vi.advanceTimersByTime(150));
    act(() => result.current.setOff(true));
    expect(result.current.open).toBe(true);
    expect(localStorage.getItem(WELCOME_KEY)).toBe("1");
  });
});
