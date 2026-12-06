import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Api, CommunitySuggestion } from "../cloud/api";
import { ShareDialog } from "../cloud/ShareDialog";
import { AdminCommunity } from "./AdminCommunity";

const ROVER: CommunitySuggestion = {
  id: "m1",
  name: "Rover base",
  maker: "ada",
  state: "suggested",
  suggested: "2026-12-05 10:00:00.000",
  decided: null,
  token: "tok1",
  thumbnail: null,
};

describe("AdminCommunity", () => {
  it("lists suggestions and approves one for the welcome card", async () => {
    const api = {
      adminCommunity: vi.fn().mockResolvedValue({ projects: [ROVER] }),
      decideCommunity: vi.fn().mockResolvedValue({ id: "m1", state: "approved" }),
      url: (p: string) => p,
    } as unknown as Api;
    render(<AdminCommunity api={api} />);
    expect(await screen.findByText("1 waiting for a look, 0 on the welcome card")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(api.decideCommunity).toHaveBeenCalledWith("m1", "approved");
    expect(await screen.findByText("0 waiting for a look, 1 on the welcome card")).toBeInTheDocument();
  });
});

describe("ShareDialog", () => {
  it("suggests the model for the community", async () => {
    const say = vi.fn();
    const api = {
      share: vi.fn().mockResolvedValue({ token: "tok1" }),
      communityState: vi.fn().mockResolvedValue({ state: null }),
      suggest: vi.fn().mockResolvedValue({ state: "suggested", token: "tok1" }),
    } as unknown as Api;
    render(<ShareDialog api={api} modelId="m1" name="Rover" onClose={vi.fn()} say={say} />);
    const box = await screen.findByRole("checkbox", { name: "Suggest it for the community" });
    await vi.waitFor(() => expect(box).toBeEnabled());
    await userEvent.click(box);
    expect(api.suggest).toHaveBeenCalledWith("m1", true);
    expect(await screen.findByText("Suggested. It shows on the welcome card once it's approved.")).toBeInTheDocument();
    expect(box).toBeChecked();
  });
});
