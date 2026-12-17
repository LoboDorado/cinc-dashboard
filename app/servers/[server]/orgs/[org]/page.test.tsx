// @vitest-environment node
import { expect, test, vi, beforeEach } from "vitest";
import { isValidElement, type ReactElement, type ReactNode } from "react";

vi.mock("@/lib/guard", () => ({ currentAccountId: async () => "acct-1" }));

const { requireObjectAccess, canManageRoleGrants } = vi.hoisted(() => ({
  requireObjectAccess: vi.fn(),
  canManageRoleGrants: vi.fn(),
}));
vi.mock("@/lib/admin/access", () => ({ requireObjectAccess, canManageRoleGrants }));
vi.mock("@/lib/cinc/safe-get", () => ({
  safeGet: async <T,>(fn: () => Promise<T>) => {
    try {
      return { data: await fn() };
    } catch (e) {
      return { error: (e as Error).message };
    }
  },
  explainRead: (e: string) => e,
}));
// The fleet reads never settle here: the test only looks at the page header,
// which renders before them.
vi.mock("@/lib/cinc/fleet-snapshot", () => ({ loadFleetSnapshot: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/lib/cinc/fleet-counts", () => ({ fetchFleetCounts: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/lib/cinc/client", () => ({ nowMs: () => 0 }));
vi.mock("@/components/fleet-dashboard", () => ({ FleetDashboard: () => null }));
vi.mock("@/components/fleet-leading-preview", () => ({ LeadingPreview: () => null }));
vi.mock("@/components/fleet-skeleton", () => ({ DashboardSkeleton: () => null }));

import OrgDashboard from "./page";
import { PageHeader } from "@/components/ui/page-header";

type Props = { children?: ReactNode; actions?: ReactNode; href?: string };

/** The PageHeader element somewhere in the tree the page returns. */
function findHeader(node: ReactNode): ReactElement<Props> | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findHeader(child);
      if (found) return found;
    }
    return null;
  }
  if (!isValidElement<Props>(node)) return null;
  if (node.type === PageHeader) return node;
  return findHeader(node.props.children);
}

async function header(): Promise<ReactElement<Props>> {
  const el = await OrgDashboard({ params: Promise.resolve({ server: "s1", org: "acme" }) });
  const h = findHeader(el);
  if (!h) throw new Error("no PageHeader");
  return h;
}

beforeEach(() => {
  vi.clearAllMocks();
  requireObjectAccess.mockResolvedValue({ serverId: "s1", org: "acme" });
});

// The sidebar no longer carries an org's Role grants link (it's the same on
// every page), so the org's Dashboard is where its admins find them.
test("links to the org's role grants for an account that manages them", async () => {
  canManageRoleGrants.mockResolvedValue(true);
  const actions = (await header()).props.actions;
  expect(isValidElement<Props>(actions)).toBe(true);
  const link = actions as ReactElement<Props>;
  expect(link.props.href).toBe("/servers/s1/orgs/acme/admin/roles");
  expect(link.props.children).toBe("Role grants");
  expect(canManageRoleGrants).toHaveBeenCalledWith("acct-1", "s1", "acme");
});

test("shows no role-grants link to an account that doesn't manage them", async () => {
  canManageRoleGrants.mockResolvedValue(false);
  expect((await header()).props.actions).toBeUndefined();
});

test("keeps the link when the org's nodes can't be read", async () => {
  requireObjectAccess.mockRejectedValue(new Error("forbidden"));
  canManageRoleGrants.mockResolvedValue(true);
  const link = (await header()).props.actions as ReactElement<Props>;
  expect(link.props.href).toBe("/servers/s1/orgs/acme/admin/roles");
});
