// @vitest-environment node
import { expect, test } from "vitest";
import { CollectorError, collectorErrorMessage, unansweredMessage } from "./errors";

test("messages reads the collector's {error: [...]} body", () => {
  expect(new CollectorError(409, { error: ["a key named ci already exists"] }).messages).toEqual([
    "a key named ci already exists",
  ]);
});

test("messages is empty for a body of any other shape", () => {
  expect(new CollectorError(502, "<html>bad gateway</html>").messages).toEqual([]);
  expect(new CollectorError(500, null).messages).toEqual([]);
  expect(new CollectorError(400, { error: "not a list" }).messages).toEqual([]);
  expect(new CollectorError(400, { error: [1, "kept", ""] }).messages).toEqual(["kept"]);
});

test("collectorErrorMessage passes 400/403/404/409 messages through and hides the rest", () => {
  const body = { error: ["this key may not publish to namespace security"] };
  expect(collectorErrorMessage(new CollectorError(403, body))).toBe(
    "this key may not publish to namespace security",
  );
  expect(collectorErrorMessage(new CollectorError(500, body))).toBe("collector error");
  expect(collectorErrorMessage(new CollectorError(401, { error: ["key expired at 2026-01-01T00:00:00Z"] }))).toBe(
    "collector error",
  );
});

test("unansweredMessage covers only a request that got no answer", () => {
  const timedOut = new Error("The operation was aborted due to timeout");
  timedOut.name = "TimeoutError";
  expect(unansweredMessage(new TypeError("fetch failed"))).toBe("couldn't reach the collector");
  expect(unansweredMessage(timedOut)).toBe("the collector didn't answer in time");
  expect(unansweredMessage(new CollectorError(500, null))).toBeNull();
  expect(unansweredMessage(new TypeError("x is undefined"))).toBeNull();
  expect(unansweredMessage(new Error("other"))).toBeNull();
  expect(unansweredMessage("boom")).toBeNull();
});
