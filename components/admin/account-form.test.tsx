import { expect, test, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "@/test/axe";
import { AccountForm } from "./account-form";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));

const ok = async () => ({ ok: true as const });
const onCreateLocal = vi.fn(ok);
const onCreateLdap = vi.fn(ok);
const onCreateLdapGroup = vi.fn<(dn: string, name: string, displayName: string) => Promise<{ ok: true } | { error: string }>>(ok);

beforeEach(() => {
  vi.clearAllMocks();
  onCreateLdapGroup.mockImplementation(ok);
});

function renderForm() {
  return render(
    <AccountForm onCreateLocal={onCreateLocal} onCreateLdap={onCreateLdap} onCreateLdapGroup={onCreateLdapGroup} />,
  );
}

test("an LDAP group needs only its DN: the name may be left to default to the CN", async () => {
  renderForm();
  await userEvent.click(screen.getByLabelText("LDAP group"));
  expect(screen.queryByLabelText("Initial password")).not.toBeInTheDocument();
  await userEvent.type(screen.getByLabelText("Group DN"), "CN=Dashboard_Users,OU=Groups,DC=example,DC=com");
  await userEvent.click(screen.getByRole("button", { name: "Create group" }));

  expect(onCreateLdapGroup).toHaveBeenCalledWith("CN=Dashboard_Users,OU=Groups,DC=example,DC=com", "", "");
  expect(onCreateLocal).not.toHaveBeenCalled();
  expect(push).toHaveBeenCalledWith("/admin/accounts");
});

test("an LDAP group's chosen name and display name are passed on", async () => {
  renderForm();
  await userEvent.click(screen.getByLabelText("LDAP group"));
  await userEvent.type(screen.getByLabelText("Group DN"), "CN=G,DC=x");
  await userEvent.type(screen.getByLabelText(/^Name/), "admins");
  await userEvent.type(screen.getByLabelText(/^Display name/), "Platform admins");
  await userEvent.click(screen.getByRole("button", { name: "Create group" }));
  expect(onCreateLdapGroup).toHaveBeenCalledWith("CN=G,DC=x", "admins", "Platform admins");
});

test("a refusal is announced, and the form stays", async () => {
  onCreateLdapGroup.mockResolvedValueOnce({ error: 'an account named "G" already exists' });
  renderForm();
  await userEvent.click(screen.getByLabelText("LDAP group"));
  await userEvent.type(screen.getByLabelText("Group DN"), "CN=G,DC=x");
  await userEvent.click(screen.getByRole("button", { name: "Create group" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("already exists");
  expect(push).not.toHaveBeenCalled();
});

test("the group option has no accessibility violations", async () => {
  const { container } = renderForm();
  await userEvent.click(screen.getByLabelText("LDAP group"));
  expect(await axe(container)).toHaveNoViolations();
});
