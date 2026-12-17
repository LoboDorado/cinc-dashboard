// @vitest-environment node
import { expect, test } from "vitest";
import { CollectorError } from "@/lib/collector/errors";
import { collectorFailureMessage, refusedResourcesField, retentionFailure, retentionKeyFix } from "./collector-failure";

function fetchFailed(): TypeError {
  return new TypeError("fetch failed");
}

function timedOut(): Error {
  const e = new Error("The operation was aborted due to timeout");
  e.name = "TimeoutError";
  return e;
}

test("collectorFailureMessage shows the collector's own message, whatever the status", () => {
  expect(collectorFailureMessage(new CollectorError(401, { error: ["key expired at 2026-12-01T00:00:00Z"] }))).toBe(
    "key expired at 2026-12-01T00:00:00Z (HTTP 401)",
  );
  expect(collectorFailureMessage(new CollectorError(403, { error: ["a", "b"] }))).toBe("a; b (HTTP 403)");
});

test("collectorFailureMessage falls back to the status when the collector sent no message", () => {
  expect(collectorFailureMessage(new CollectorError(502, "<html>Bad gateway</html>"))).toBe(
    "the collector answered HTTP 502",
  );
});

test("collectorFailureMessage explains a request that got no answer", () => {
  expect(collectorFailureMessage(fetchFailed())).toBe("couldn't reach the collector");
  expect(collectorFailureMessage(timedOut())).toBe("the collector didn't answer in time");
});

test("collectorFailureMessage leaves anything else to the caller", () => {
  expect(collectorFailureMessage(new Error("audit write failed"))).toBeNull();
  expect(collectorFailureMessage(new TypeError("x is undefined"))).toBeNull();
  expect(collectorFailureMessage("boom")).toBeNull();
});

test("retentionFailure reads a 404 as a collector older than 0.1.6", () => {
  expect(retentionFailure(new CollectorError(404, { error: ["not found"] }))).toEqual({ kind: "unsupported" });
});

test("retentionFailure reads a 403 as the dashboard's key lacking retention:admin, keeping the collector's message", () => {
  expect(retentionFailure(new CollectorError(403, { error: ["missing permission retention:admin"] }))).toEqual({
    kind: "key_forbidden",
    message: "missing permission retention:admin (HTTP 403)",
  });
});

test("retentionFailure explains anything else collectorFailureMessage does, and leaves the rest to the caller", () => {
  expect(retentionFailure(new CollectorError(500, null))).toEqual({
    kind: "error",
    message: "the collector answered HTTP 500",
  });
  expect(retentionFailure(fetchFailed())).toEqual({ kind: "error", message: "couldn't reach the collector" });
  expect(retentionFailure(new Error("audit write failed"))).toBeNull();
});

test("retentionKeyFix names the key in the collector's token update command", () => {
  expect(retentionKeyFix("cinc-dashboard")).toBe("cinc-collector token update -name cinc-dashboard -preset admin");
});

test("refusedResourcesField spots an older collector's strict decoder refusing converge_runs.resources, and nothing else", () => {
  expect(
    refusedResourcesField(new CollectorError(400, { error: ['invalid JSON body: json: unknown field "resources"'] })),
  ).toBe(true);
  expect(
    refusedResourcesField(new CollectorError(400, { error: ["converge_runs.resources must be \"all\" or \"changed\""] })),
  ).toBe(false);
  expect(refusedResourcesField(new CollectorError(500, { error: ['unknown field "resources"'] }))).toBe(false);
  expect(refusedResourcesField(new Error('unknown field "resources"'))).toBe(false);
});
