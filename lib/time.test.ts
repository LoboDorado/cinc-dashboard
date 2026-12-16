// @vitest-environment node
import { describe, it, expect } from "vitest";
import { elapsedMs, formatDuration, relativeAgo } from "./time";

describe("relativeAgo", () => {
  it("reads under five seconds as 'just now'", () => {
    expect(relativeAgo(0)).toBe("just now");
    expect(relativeAgo(4_000)).toBe("just now");
  });

  it("clamps a negative delta (clock skew) to 'just now'", () => {
    expect(relativeAgo(-10_000)).toBe("just now");
  });

  it("reports seconds, minutes, hours, and days", () => {
    expect(relativeAgo(10_000)).toBe("10s ago");
    expect(relativeAgo(90_000)).toBe("1m ago");
    expect(relativeAgo(2 * 60 * 60 * 1000)).toBe("2h ago");
    expect(relativeAgo(3 * 24 * 60 * 60 * 1000)).toBe("3d ago");
  });
});

describe("formatDuration", () => {
  it("shows milliseconds under a second", () => {
    expect(formatDuration(0)).toBe("0ms");
    expect(formatDuration(850)).toBe("850ms");
  });

  it("shows tenths of a second under a minute, rounding down", () => {
    expect(formatDuration(1_000)).toBe("1.0s");
    expect(formatDuration(4_260)).toBe("4.2s");
    expect(formatDuration(59_999)).toBe("59.9s");
  });

  it("shows minutes and seconds under an hour, then hours and minutes", () => {
    expect(formatDuration(60_000)).toBe("1m 0s");
    expect(formatDuration(192_500)).toBe("3m 12s");
    expect(formatDuration(3_900_000)).toBe("1h 5m");
  });

  it("reads a missing, negative or non-finite duration as a dash", () => {
    expect(formatDuration(null)).toBe("—");
    expect(formatDuration(undefined)).toBe("—");
    expect(formatDuration(-5)).toBe("—");
    expect(formatDuration(Number.NaN)).toBe("—");
  });
});

describe("elapsedMs", () => {
  it("is the time between two ISO 8601 timestamps", () => {
    expect(elapsedMs("2026-12-16T10:00:00Z", "2026-12-16T10:03:12.5Z")).toBe(192_500);
  });

  it("is null when either end is missing or unparseable", () => {
    expect(elapsedMs("2026-12-16T10:00:00Z", null)).toBeNull();
    expect(elapsedMs(null, "2026-12-16T10:00:00Z")).toBeNull();
    expect(elapsedMs("2026-12-16T10:00:00Z", "soon")).toBeNull();
  });
});
