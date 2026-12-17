import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "@/test/axe";
import { NewKeyForm } from "./new-key-form";

function renderForm(onCreate = vi.fn(), namespaces = ["security", "app"]) {
  render(
    <NewKeyForm
      listHref="/admin/collectors/c1/keys"
      namespaces={namespaces}
      namespacesError={null}
      onCreate={onCreate}
    />,
  );
  return onCreate;
}

describe("NewKeyForm", () => {
  it("has no axe violations, with the custom permission and namespace fields showing", async () => {
    const user = userEvent.setup();
    renderForm();
    await user.selectOptions(screen.getByLabelText("Permissions"), "custom");
    await user.click(screen.getByLabelText("profiles:write"));
    expect(await axe(document.body)).toHaveNoViolations();
  });

  it("sends a publisher key's name, namespaces and default 90-day expiry, then shows its value once", async () => {
    const user = userEvent.setup();
    const onCreate = renderForm(vi.fn().mockResolvedValue({ ok: true, name: "ci", secret: "cinc_0123" }));

    await user.type(screen.getByLabelText("Name"), "ci");
    await user.selectOptions(screen.getByLabelText("Permissions"), "publisher");
    await user.click(screen.getByLabelText("security"));
    await user.click(screen.getByRole("button", { name: "Create key" }));

    expect(onCreate).toHaveBeenCalledWith({
      name: "ci",
      description: "",
      preset: "publisher",
      permissions: [],
      namespaces: ["security"],
      expiresInDays: 90,
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/shown only once/);
    expect(screen.getByLabelText("API key for ci")).toHaveValue("cinc_0123");
    expect(screen.getByRole("button", { name: "Copy key" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Done" })).toHaveAttribute("href", "/admin/collectors/c1/keys");
    expect(screen.queryByRole("button", { name: "Create key" })).not.toBeInTheDocument();
  });

  it("refuses a publisher key with no namespace without calling the action", async () => {
    const user = userEvent.setup();
    const onCreate = renderForm();
    await user.type(screen.getByLabelText("Name"), "ci");
    await user.selectOptions(screen.getByLabelText("Permissions"), "publisher");
    await user.click(screen.getByRole("button", { name: "Create key" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/namespace/);
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("sends a key that never expires as null, and all namespaces as *", async () => {
    const user = userEvent.setup();
    const onCreate = renderForm(vi.fn().mockResolvedValue({ ok: true, name: "ops", secret: "cinc_x" }));
    await user.type(screen.getByLabelText("Name"), "ops");
    await user.selectOptions(screen.getByLabelText("Permissions"), "custom");
    await user.click(screen.getByLabelText("profiles:delete"));
    await user.click(screen.getByLabelText(/All namespaces/));
    await user.click(screen.getByLabelText("Never expires"));
    await user.click(screen.getByRole("button", { name: "Create key" }));
    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        preset: "custom",
        permissions: ["profiles:delete"],
        namespaces: ["*"],
        expiresInDays: null,
      }),
    );
  });

  it("shows the collector's refusal", async () => {
    const user = userEvent.setup();
    renderForm(vi.fn().mockResolvedValue({ error: "a key named ci already exists" }));
    await user.type(screen.getByLabelText("Name"), "ci");
    await user.click(screen.getByRole("button", { name: "Create key" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("a key named ci already exists");
  });
});
