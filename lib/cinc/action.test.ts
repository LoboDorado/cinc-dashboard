// @vitest-environment node
import { expect, test, vi } from "vitest";
import { runAction, parseJsonObject } from "./action";
import { CincError } from "./errors";
import { AccessDeniedError } from "../admin/access";
import { DelegationDeniedError } from "../admin/grants";
import { CollectorError } from "../collector/errors";
import { ProfilePublisherGrantError } from "../admin/profile-publishers";
import { NameTakenError } from "../db/unique";

test("runAction returns ok on success", async () => {
  expect(await runAction(async () => undefined)).toEqual({ ok: true });
});

test("runAction revalidates every path in an array, not just a single string", async () => {
  const { revalidatePath } = await import("next/cache");
  vi.mocked(revalidatePath).mockClear();

  await runAction(async () => undefined, { revalidate: ["/roles", "/servers/s1/orgs/acme/roles/my-role"] });

  expect(revalidatePath).toHaveBeenNthCalledWith(1, "/roles", "layout");
  expect(revalidatePath).toHaveBeenNthCalledWith(2, "/servers/s1/orgs/acme/roles/my-role", "layout");
});

test("runAction maps 403 to forbidden", async () => {
  const r = await runAction(async () => {
    throw new CincError(403, {});
  });
  expect(r).toEqual({ error: "forbidden" });
});

test("runAction maps a role-grant denial to forbidden", async () => {
  const r = await runAction(async () => {
    throw new AccessDeniedError();
  });
  expect(r).toEqual({ error: "forbidden" });
});

test("runAction maps a delegation-cap denial to forbidden", async () => {
  const r = await runAction(async () => {
    throw new DelegationDeniedError();
  });
  expect(r).toEqual({ error: "forbidden" });
});

test("runAction maps 404 to not found", async () => {
  const r = await runAction(async () => {
    throw new CincError(404, {});
  });
  expect(r).toEqual({ error: "not found" });
});

test("runAction maps 409 to already exists", async () => {
  const r = await runAction(async () => {
    throw new CincError(409, {});
  });
  expect(r).toEqual({ error: "already exists" });
});

test("runAction reports other statuses generically", async () => {
  const r = await runAction(async () => {
    throw new CincError(500, {});
  });
  expect(r).toEqual({ error: "server error (500)" });
});

test.each([400, 403, 404, 409])(
  "runAction passes a collector %i's own message through",
  async (status) => {
    const r = await runAction(async () => {
      throw new CollectorError(status, { error: ["namespace security does not exist"] });
    });
    expect(r).toEqual({ error: "namespace security does not exist" });
  },
);

test("runAction joins several collector messages", async () => {
  const r = await runAction(async () => {
    throw new CollectorError(400, { error: ["first problem", "second problem"] });
  });
  expect(r).toEqual({ error: "first problem; second problem" });
});

test("runAction falls back to a status word when a passed-through collector error has no message", async () => {
  expect(await runAction(async () => Promise.reject(new CollectorError(400, "")))).toEqual({ error: "bad request" });
  expect(await runAction(async () => Promise.reject(new CollectorError(403, null)))).toEqual({ error: "forbidden" });
  expect(await runAction(async () => Promise.reject(new CollectorError(404, { error: [] })))).toEqual({
    error: "not found",
  });
  expect(await runAction(async () => Promise.reject(new CollectorError(409, { error: "x" })))).toEqual({
    error: "already exists",
  });
});

test.each([401, 413, 500, 502])("runAction hides a collector %i behind a generic message", async (status) => {
  const r = await runAction(async () => {
    throw new CollectorError(status, { error: ["failed to store profile tarball"] });
  });
  expect(r).toEqual({ error: "collector error" });
});

test("runAction reports a rejected profile publisher grant with its own message", async () => {
  const r = await runAction(async () => {
    throw new ProfilePublisherGrantError("invalid namespace");
  });
  expect(r).toEqual({ error: "invalid namespace" });
});

test("runAction rethrows non-CincError so it isn't swallowed", async () => {
  await expect(
    runAction(async () => {
      throw new TypeError("boom");
    }),
  ).rejects.toThrow("boom");
});

test("parseJsonObject accepts a JSON object", () => {
  expect(parseJsonObject('{"a":1}')).toEqual({ ok: true, value: { a: 1 } });
});

test("parseJsonObject rejects arrays, primitives, null, and invalid JSON", () => {
  expect(parseJsonObject("[1,2]")).toEqual({ ok: false });
  expect(parseJsonObject('"str"')).toEqual({ ok: false });
  expect(parseJsonObject("42")).toEqual({ ok: false });
  expect(parseJsonObject("null")).toEqual({ ok: false });
  expect(parseJsonObject("{not json}")).toEqual({ ok: false });
});

test("runAction reports a taken name with its own message", async () => {
  const r = await runAction(async () => {
    throw new NameTakenError('a collector named "a" is already registered');
  });
  expect(r).toEqual({ error: 'a collector named "a" is already registered' });
});
