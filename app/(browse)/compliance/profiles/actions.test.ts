// @vitest-environment node
import { beforeEach, expect, test, vi } from "vitest";
import { revalidatePath } from "next/cache";

const mocks = vi.hoisted(() => ({
  requireProfilePublisher: vi.fn(),
  getCollectorConnection: vi.fn(),
  deleteCollectorProfile: vi.fn(),
}));

vi.mock("@/lib/guard", () => ({
  currentAccount: async () => ({ id: "acct-1", username: "anna", displayName: "Anna", authSource: "local" }),
}));
vi.mock("@/lib/admin/profile-publishers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin/profile-publishers")>()),
  requireProfilePublisher: mocks.requireProfilePublisher,
}));
vi.mock("@/lib/collector/library", () => ({
  getCollectorConnection: mocks.getCollectorConnection,
  deleteCollectorProfile: mocks.deleteCollectorProfile,
}));

import { AccessDeniedError } from "@/lib/admin/access";
import { CollectorError } from "@/lib/collector/errors";
import { deleteProfileVersionAction } from "./actions";

const C1 = "11111111-1111-4111-8111-111111111111";
const CONN = { collectorId: C1, baseUrl: "https://collector.test", bearerToken: "t", tlsNoVerify: false };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireProfilePublisher.mockResolvedValue(undefined);
  mocks.getCollectorConnection.mockResolvedValue(CONN);
  mocks.deleteCollectorProfile.mockResolvedValue(undefined);
});

test("a publisher deletes one version, attributed to them, and the page is refreshed", async () => {
  await expect(deleteProfileVersionAction(C1, "security", "cis-rhel9", "1.2.0")).resolves.toEqual({ ok: true });

  expect(mocks.requireProfilePublisher).toHaveBeenCalledWith("acct-1", C1, "security");
  expect(mocks.deleteCollectorProfile).toHaveBeenCalledWith(
    CONN,
    { accountId: "acct-1", onBehalfOf: "anna" },
    { namespace: "security", name: "cis-rhel9", version: "1.2.0" },
  );
  expect(revalidatePath).toHaveBeenCalledWith("/compliance/profiles", "layout");
});

test("someone who isn't a publisher on the namespace is refused and nothing is deleted", async () => {
  mocks.requireProfilePublisher.mockRejectedValue(new AccessDeniedError());

  await expect(deleteProfileVersionAction(C1, "security", "cis-rhel9", "1.2.0")).resolves.toEqual({
    error: "forbidden",
  });
  expect(mocks.getCollectorConnection).not.toHaveBeenCalled();
  expect(mocks.deleteCollectorProfile).not.toHaveBeenCalled();
});

test("the collector's 404 message is passed back", async () => {
  mocks.deleteCollectorProfile.mockRejectedValue(new CollectorError(404, { error: ["profile not found"] }));

  await expect(deleteProfileVersionAction(C1, "security", "cis-rhel9", "9.9.9")).resolves.toEqual({
    error: "profile not found",
  });
});

test("an unknown collector is reported, not thrown", async () => {
  mocks.getCollectorConnection.mockResolvedValue(null);

  await expect(deleteProfileVersionAction(C1, "security", "cis-rhel9", "1.2.0")).resolves.toEqual({
    error: "no such collector",
  });
  expect(mocks.deleteCollectorProfile).not.toHaveBeenCalled();
});

test("arguments that aren't strings are refused before any check (a Server Action's types are erased)", async () => {
  // ["security"] stringifies to "security", so without this it would pass the grant check.
  const namespace = ["security"] as unknown as string;

  await expect(deleteProfileVersionAction(C1, namespace, "cis-rhel9", "1.2.0")).resolves.toEqual({
    error: "invalid request",
  });
  expect(mocks.requireProfilePublisher).not.toHaveBeenCalled();
  expect(mocks.deleteCollectorProfile).not.toHaveBeenCalled();
});

test("a collector that can't be reached, or doesn't answer in time, is reported, not thrown", async () => {
  mocks.deleteCollectorProfile.mockRejectedValue(new TypeError("fetch failed"));
  await expect(deleteProfileVersionAction(C1, "security", "cis-rhel9", "1.2.0")).resolves.toEqual({
    error: "couldn't reach the collector",
  });

  const timedOut = new Error("The operation was aborted due to timeout");
  timedOut.name = "TimeoutError";
  mocks.deleteCollectorProfile.mockRejectedValue(timedOut);
  await expect(deleteProfileVersionAction(C1, "security", "cis-rhel9", "1.2.0")).resolves.toEqual({
    error: "the collector didn't answer in time",
  });
});

test("any other failure still propagates", async () => {
  mocks.deleteCollectorProfile.mockRejectedValue(new TypeError("x is undefined"));
  await expect(deleteProfileVersionAction(C1, "security", "cis-rhel9", "1.2.0")).rejects.toThrow("x is undefined");
});
