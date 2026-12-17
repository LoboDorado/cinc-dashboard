import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }) }));

import { ProfileDeleteButton } from "./profile-delete-button";

beforeEach(() => refresh.mockReset());

describe("ProfileDeleteButton", () => {
  it("deletes only after the confirmation prompt, then refreshes", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn().mockResolvedValue({ ok: true });
    render(<ProfileDeleteButton profile="security/cis-rhel9" version="1.2.0" onDelete={onDelete} />);

    await user.click(screen.getByRole("button", { name: "Delete security/cis-rhel9 version 1.2.0" }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Delete security/cis-rhel9 version 1.2.0?" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Delete version" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("cancelling deletes nothing", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(<ProfileDeleteButton profile="security/cis-rhel9" version="1.2.0" onDelete={onDelete} />);

    await user.click(screen.getByRole("button", { name: /Delete security/ }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a refusal as an alert", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn().mockResolvedValue({ error: "forbidden" });
    render(<ProfileDeleteButton profile="security/cis-rhel9" version="1.2.0" onDelete={onDelete} />);

    await user.click(screen.getByRole("button", { name: /Delete security/ }));
    await user.click(screen.getByRole("button", { name: "Delete version" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("You don't have permission to delete from security.");
    expect(refresh).not.toHaveBeenCalled();
  });
});
