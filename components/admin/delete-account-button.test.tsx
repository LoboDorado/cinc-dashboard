import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "@/test/axe";

const push = vi.fn();
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh, replace: vi.fn() }) }));

import { DeleteAccountButton } from "./delete-account-button";

beforeEach(() => {
  push.mockReset();
  refresh.mockReset();
});

describe("DeleteAccountButton", () => {
  it("deletes only after the confirmation prompt, then returns to the account list", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn().mockResolvedValue({ ok: true });
    render(<DeleteAccountButton name="jdoe" authSource="local" onDelete={onDelete} />);

    await user.click(screen.getByRole("button", { name: "Delete account" }));
    expect(onDelete).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog", { name: "Delete the account jdoe?" });
    expect(dialog).toHaveTextContent("can no longer sign in");

    await user.click(within(dialog).getByRole("button", { name: "Delete account" }));
    await vi.waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/admin/accounts"));
  });

  it("warns that an LDAP group member's account comes back at their next sign-in", async () => {
    const user = userEvent.setup();
    render(<DeleteAccountButton name="jdoe" authSource="ldap" onDelete={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Delete account" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("LDAP group");
  });

  it("cancelling deletes nothing", async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    render(<DeleteAccountButton name="jdoe" authSource="local" onDelete={onDelete} />);
    await user.click(screen.getByRole("button", { name: "Delete account" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onDelete).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows a refusal as an alert", async () => {
    const user = userEvent.setup();
    const onDelete = vi
      .fn()
      .mockResolvedValue({ error: "This is the last account with Platform Admin. Grant Platform Admin to another account first." });
    render(<DeleteAccountButton name="root" authSource="local" onDelete={onDelete} />);
    await user.click(screen.getByRole("button", { name: "Delete account" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("last account with Platform Admin");
    expect(push).not.toHaveBeenCalled();
  });

  it("has no axe violations with the prompt open", async () => {
    const user = userEvent.setup();
    const { container } = render(<DeleteAccountButton name="jdoe" authSource="local" onDelete={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Delete account" }));
    expect(await axe(container)).toHaveNoViolations();
  });
});
