// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { revalidatePath } from "next/cache";
import { CollectorError } from "@/lib/collector/errors";
import { expiryAfterDays } from "@/lib/collector/permissions";

vi.mock("@/lib/guard", () => ({
  currentAccount: async () => ({ id: "acct-1", username: "alice", displayName: "Alice", authSource: "local" }),
  currentAccountId: async () => "acct-1",
}));

const {
  requirePlatformAdmin,
  getCollectorConnection,
  createCollectorKey,
  revokeCollectorKey,
  createCollectorNamespace,
  deleteCollectorNamespace,
  updateCollectorRetention,
  grantProfilePublisher,
  revokeProfilePublisher,
} = vi.hoisted(() => ({
  requirePlatformAdmin: vi.fn(),
  getCollectorConnection: vi.fn(),
  createCollectorKey: vi.fn(),
  revokeCollectorKey: vi.fn(),
  createCollectorNamespace: vi.fn(),
  deleteCollectorNamespace: vi.fn(),
  updateCollectorRetention: vi.fn(),
  grantProfilePublisher: vi.fn(),
  revokeProfilePublisher: vi.fn(),
}));
vi.mock("@/lib/admin/access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin/access")>()),
  requirePlatformAdmin,
}));
vi.mock("@/lib/collector/library", () => ({
  getCollectorConnection,
  createCollectorKey,
  revokeCollectorKey,
  createCollectorNamespace,
  deleteCollectorNamespace,
  updateCollectorRetention,
}));
vi.mock("@/lib/admin/profile-publishers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin/profile-publishers")>()),
  grantProfilePublisher,
  revokeProfilePublisher,
}));

import {
  createCollectorKeyAction,
  revokeCollectorKeyAction,
  createNamespaceAction,
  deleteNamespaceAction,
  updateRetentionAction,
  grantPublisherAction,
  revokePublisherAction,
} from "./actions";
import type { KeyFormValues } from "./input";

const conn = { collectorId: "c1", baseUrl: "https://collector.example.com", bearerToken: "tok", tlsNoVerify: false };
const audit = { accountId: "acct-1", onBehalfOf: "alice" };
const now = new Date("2026-12-11T12:00:00Z");

const keyValues: KeyFormValues = {
  name: "ci-publisher",
  description: "GitHub Actions",
  preset: "publisher",
  permissions: [],
  namespaces: ["security"],
  expiresInDays: 90,
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  requirePlatformAdmin.mockReset().mockResolvedValue(undefined);
  getCollectorConnection.mockReset().mockResolvedValue(conn);
  createCollectorKey.mockReset();
  revokeCollectorKey.mockReset().mockResolvedValue(undefined);
  createCollectorNamespace.mockReset();
  deleteCollectorNamespace.mockReset().mockResolvedValue(undefined);
  updateCollectorRetention.mockReset();
  grantProfilePublisher.mockReset().mockResolvedValue(undefined);
  revokeProfilePublisher.mockReset().mockResolvedValue(undefined);
  vi.mocked(revalidatePath).mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

async function denied() {
  const { AccessDeniedError } = await import("@/lib/admin/access");
  return new AccessDeniedError();
}

describe("createCollectorKeyAction", () => {
  test("checks platform-admin access, then creates the key for the signed-in person and returns its one-time value", async () => {
    createCollectorKey.mockResolvedValueOnce({ id: "k1", name: "ci-publisher", secret: "cinc_abc" });
    await expect(createCollectorKeyAction("c1", keyValues)).resolves.toEqual({
      ok: true,
      name: "ci-publisher",
      secret: "cinc_abc",
    });
    expect(requirePlatformAdmin).toHaveBeenCalledWith("acct-1");
    expect(getCollectorConnection).toHaveBeenCalledWith("c1");
    expect(createCollectorKey).toHaveBeenCalledWith(conn, audit, {
      name: "ci-publisher",
      description: "GitHub Actions",
      preset: "publisher",
      namespaces: ["security"],
      expiresAt: expiryAfterDays(90, now),
    });
    expect(revalidatePath).toHaveBeenCalledWith("/admin/collectors/c1", "layout");
  });

  test("builds explicit grants from custom permissions", async () => {
    createCollectorKey.mockResolvedValueOnce({ id: "k1", name: "ops", secret: "cinc_def" });
    await createCollectorKeyAction("c1", {
      ...keyValues,
      name: "ops",
      preset: "custom",
      permissions: ["namespaces:admin", "profiles:delete"],
      namespaces: ["*"],
      expiresInDays: null,
    });
    expect(createCollectorKey).toHaveBeenCalledWith(conn, audit, {
      name: "ops",
      description: "GitHub Actions",
      permissions: [
        { permission: "profiles:delete", namespaces: ["*"] },
        { permission: "namespaces:admin" },
      ],
    });
  });

  test("is forbidden for anyone but a Platform Admin, before the collector is touched", async () => {
    requirePlatformAdmin.mockRejectedValueOnce(await denied());
    await expect(createCollectorKeyAction("c1", keyValues)).resolves.toEqual({ error: "forbidden" });
    expect(getCollectorConnection).not.toHaveBeenCalled();
    expect(createCollectorKey).not.toHaveBeenCalled();
  });

  test("refuses invalid input without calling the collector", async () => {
    const res = await createCollectorKeyAction("c1", { ...keyValues, preset: "publisher", namespaces: [] });
    expect(res).toEqual({ error: expect.stringMatching(/namespace/) });
    expect(createCollectorKey).not.toHaveBeenCalled();
  });

  test("passes the collector's own 409 message through", async () => {
    createCollectorKey.mockRejectedValueOnce(
      new CollectorError(409, { error: ["a key named ci-publisher already exists"] }),
    );
    await expect(createCollectorKeyAction("c1", keyValues)).resolves.toEqual({
      error: "a key named ci-publisher already exists",
    });
  });

  test("reports an unknown collector", async () => {
    getCollectorConnection.mockResolvedValueOnce(null);
    await expect(createCollectorKeyAction("c1", keyValues)).resolves.toEqual({ error: "no such collector" });
    expect(createCollectorKey).not.toHaveBeenCalled();
  });

  test("reports a collector it couldn't reach instead of throwing", async () => {
    createCollectorKey.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(createCollectorKeyAction("c1", keyValues)).resolves.toEqual({
      error: "couldn't reach the collector",
    });
  });

  test("lets any other failure (a failed audit write, say) propagate", async () => {
    createCollectorKey.mockRejectedValueOnce(new Error("audit write failed"));
    await expect(createCollectorKeyAction("c1", keyValues)).rejects.toThrow("audit write failed");
  });
});

describe("revokeCollectorKeyAction", () => {
  test("checks platform-admin access, then revokes the key by id", async () => {
    await expect(revokeCollectorKeyAction("c1", "k1")).resolves.toEqual({ ok: true });
    expect(requirePlatformAdmin).toHaveBeenCalledWith("acct-1");
    expect(revokeCollectorKey).toHaveBeenCalledWith(conn, audit, "k1");
    expect(revalidatePath).toHaveBeenCalledWith("/admin/collectors/c1", "layout");
  });

  test("is forbidden for anyone but a Platform Admin", async () => {
    requirePlatformAdmin.mockRejectedValueOnce(await denied());
    await expect(revokeCollectorKeyAction("c1", "k1")).resolves.toEqual({ error: "forbidden" });
    expect(revokeCollectorKey).not.toHaveBeenCalled();
  });

  test("passes the collector's 404 message through", async () => {
    revokeCollectorKey.mockRejectedValueOnce(new CollectorError(404, { error: ["key not found"] }));
    await expect(revokeCollectorKeyAction("c1", "k1")).resolves.toEqual({ error: "key not found" });
  });
});

describe("createNamespaceAction", () => {
  test("checks platform-admin access, then creates the namespace, trimmed", async () => {
    createCollectorNamespace.mockResolvedValueOnce({ name: "security" });
    await expect(
      createNamespaceAction("c1", { name: " security ", description: " Security baselines " }),
    ).resolves.toEqual({ ok: true });
    expect(requirePlatformAdmin).toHaveBeenCalledWith("acct-1");
    expect(createCollectorNamespace).toHaveBeenCalledWith(conn, audit, {
      name: "security",
      description: "Security baselines",
    });
  });

  test("refuses a name the collector would refuse, without calling it", async () => {
    await expect(createNamespaceAction("c1", { name: "Security!", description: "" })).resolves.toEqual({
      error: expect.stringMatching(/namespace/),
    });
    expect(createCollectorNamespace).not.toHaveBeenCalled();
  });

  test("is forbidden for anyone but a Platform Admin", async () => {
    requirePlatformAdmin.mockRejectedValueOnce(await denied());
    await expect(createNamespaceAction("c1", { name: "security", description: "" })).resolves.toEqual({
      error: "forbidden",
    });
    expect(createCollectorNamespace).not.toHaveBeenCalled();
  });
});

describe("deleteNamespaceAction", () => {
  test("checks platform-admin access, then deletes the namespace by name", async () => {
    await expect(deleteNamespaceAction("c1", "security")).resolves.toEqual({ ok: true });
    expect(requirePlatformAdmin).toHaveBeenCalledWith("acct-1");
    expect(deleteCollectorNamespace).toHaveBeenCalledWith(conn, audit, "security");
  });

  test("shows the collector's 409 message for a namespace that isn't empty", async () => {
    deleteCollectorNamespace.mockRejectedValueOnce(
      new CollectorError(409, { error: ["namespace security still holds profile versions"] }),
    );
    await expect(deleteNamespaceAction("c1", "security")).resolves.toEqual({
      error: "namespace security still holds profile versions",
    });
  });

  test("is forbidden for anyone but a Platform Admin", async () => {
    requirePlatformAdmin.mockRejectedValueOnce(await denied());
    await expect(deleteNamespaceAction("c1", "security")).resolves.toEqual({ error: "forbidden" });
    expect(deleteCollectorNamespace).not.toHaveBeenCalled();
  });
});

describe("updateRetentionAction", () => {
  const settings = {
    convergeRuns: { keepPerNode: 50, maxAgeDays: 30, rawMessages: "latest" as const },
    complianceReports: { keepPerNode: 1, maxAgeDays: 0 },
  };
  const saved = { ...settings, org: "acme", updatedAt: "2026-12-16T15:00:00Z", updatedBy: "key cinc-dashboard for alice", lastPrune: null };

  test("checks platform-admin access, then puts the checked settings and returns what the collector saved", async () => {
    updateCollectorRetention.mockResolvedValueOnce(saved);
    await expect(
      updateRetentionAction("c1", { ...settings, extra: true } as unknown as typeof settings),
    ).resolves.toEqual({ ok: true, retention: saved });
    expect(requirePlatformAdmin).toHaveBeenCalledWith("acct-1");
    expect(getCollectorConnection).toHaveBeenCalledWith("c1");
    expect(updateCollectorRetention).toHaveBeenCalledWith(conn, audit, settings);
    expect(revalidatePath).toHaveBeenCalledWith("/admin/collectors/c1", "layout");
  });

  test("passes the resources setting (collector 0.2.0) through, checked", async () => {
    const withResources = { ...settings, convergeRuns: { ...settings.convergeRuns, resources: "changed" as const } };
    const savedWith = { ...saved, convergeRuns: withResources.convergeRuns };
    updateCollectorRetention.mockResolvedValueOnce(savedWith);
    await expect(updateRetentionAction("c1", withResources)).resolves.toEqual({ ok: true, retention: savedWith });
    expect(updateCollectorRetention).toHaveBeenCalledWith(conn, audit, withResources);
  });

  test("leaves the resources setting out when the form did (a collector older than 0.2.0)", async () => {
    updateCollectorRetention.mockResolvedValueOnce(saved);
    await updateRetentionAction("c1", settings);
    expect(updateCollectorRetention.mock.calls[0][2].convergeRuns).not.toHaveProperty("resources");
  });

  test("refuses an unknown resources setting without calling the collector", async () => {
    const res = await updateRetentionAction("c1", {
      ...settings,
      convergeRuns: { ...settings.convergeRuns, resources: "some" },
    } as unknown as typeof settings);
    expect(res).toEqual({ error: "resources kept must be one of all, changed" });
    expect(updateCollectorRetention).not.toHaveBeenCalled();
  });

  test("explains a collector older than 0.2.0 refusing the resources setting", async () => {
    updateCollectorRetention.mockRejectedValueOnce(
      new CollectorError(400, { error: ['invalid JSON body: json: unknown field "resources"'] }),
    );
    const res = await updateRetentionAction("c1", {
      ...settings,
      convergeRuns: { ...settings.convergeRuns, resources: "changed" },
    });
    expect(res).toEqual({ error: expect.stringMatching(/older than 0\.2\.0, so it refused the resources setting/) });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  test("refuses out-of-bounds values without calling the collector", async () => {
    const res = await updateRetentionAction("c1", {
      ...settings,
      complianceReports: { keepPerNode: -1, maxAgeDays: 0 },
    });
    expect(res).toEqual({ error: expect.stringMatching(/Compliance reports kept per node/) });
    expect(updateCollectorRetention).not.toHaveBeenCalled();
  });

  test("is forbidden for anyone but a Platform Admin, before the collector is touched", async () => {
    requirePlatformAdmin.mockRejectedValueOnce(await denied());
    await expect(updateRetentionAction("c1", settings)).resolves.toEqual({ error: "forbidden" });
    expect(getCollectorConnection).not.toHaveBeenCalled();
    expect(updateCollectorRetention).not.toHaveBeenCalled();
  });

  test("shows the collector's 400 message as the validation error", async () => {
    updateCollectorRetention.mockRejectedValueOnce(
      new CollectorError(400, { error: ["converge_runs.keep_per_node must be between 0 and 10000"] }),
    );
    await expect(updateRetentionAction("c1", settings)).resolves.toEqual({
      error: "converge_runs.keep_per_node must be between 0 and 10000",
    });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  test("explains a 404 as a collector older than 0.1.6", async () => {
    updateCollectorRetention.mockRejectedValueOnce(new CollectorError(404, { error: ["not found"] }));
    await expect(updateRetentionAction("c1", settings)).resolves.toEqual({
      error: expect.stringMatching(/older than 0\.1\.6/),
    });
  });

  test("explains a 403 as the dashboard's key lacking retention:admin, with the fix", async () => {
    updateCollectorRetention.mockRejectedValueOnce(new CollectorError(403, { error: ["forbidden"] }));
    const res = await updateRetentionAction("c1", settings);
    expect(res).toEqual({ error: expect.stringContaining("retention:admin") });
    expect(res).toEqual({ error: expect.stringContaining("cinc-collector token update -name <key name> -preset admin") });
  });

  test("reports a collector it couldn't reach, and lets any other failure propagate", async () => {
    updateCollectorRetention.mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(updateRetentionAction("c1", settings)).resolves.toEqual({ error: "couldn't reach the collector" });
    updateCollectorRetention.mockRejectedValueOnce(new Error("audit write failed"));
    await expect(updateRetentionAction("c1", settings)).rejects.toThrow("audit write failed");
  });
});

describe("grantPublisherAction", () => {
  test("grants as the signed-in account, which grantProfilePublisher checks is a Platform Admin", async () => {
    await expect(grantPublisherAction("c1", { accountId: "acct-2", namespace: " security " })).resolves.toEqual({
      ok: true,
    });
    expect(grantProfilePublisher).toHaveBeenCalledWith("acct-1", "acct-2", "c1", "security");
    expect(revalidatePath).toHaveBeenCalledWith("/admin/collectors/c1", "layout");
    expect(revalidatePath).toHaveBeenCalledWith("/admin/accounts/acct-2", "layout");
  });

  test("maps the library's denial to forbidden", async () => {
    grantProfilePublisher.mockRejectedValueOnce(await denied());
    await expect(grantPublisherAction("c1", { accountId: "acct-2", namespace: "*" })).resolves.toEqual({
      error: "forbidden",
    });
  });

  test("shows the library's message for a bad namespace or a missing account", async () => {
    const { ProfilePublisherGrantError } = await import("@/lib/admin/profile-publishers");
    grantProfilePublisher.mockRejectedValueOnce(new ProfilePublisherGrantError("no such account or collector"));
    await expect(grantPublisherAction("c1", { accountId: "nope", namespace: "*" })).resolves.toEqual({
      error: "no such account or collector",
    });
  });

  test("passes non-string fields on as empty strings, for the library to refuse", async () => {
    await grantPublisherAction("c1", { accountId: 7, namespace: null } as unknown as {
      accountId: string;
      namespace: string;
    });
    expect(grantProfilePublisher).toHaveBeenCalledWith("acct-1", "", "c1", "");
  });
});

describe("revokePublisherAction", () => {
  test("revokes by grant id as the signed-in account", async () => {
    await expect(revokePublisherAction("c1", "g1")).resolves.toEqual({ ok: true });
    expect(revokeProfilePublisher).toHaveBeenCalledWith("acct-1", "g1");
    expect(revalidatePath).toHaveBeenCalledWith("/admin/collectors/c1", "layout");
    expect(revalidatePath).toHaveBeenCalledWith("/admin/accounts", "layout");
  });

  test("maps the library's denial to forbidden", async () => {
    revokeProfilePublisher.mockRejectedValueOnce(await denied());
    await expect(revokePublisherAction("c1", "g1")).resolves.toEqual({ error: "forbidden" });
  });
});
