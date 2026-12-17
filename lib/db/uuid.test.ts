import { expect, test } from "vitest";
import { isUuid } from "./uuid";

test("accepts a canonical uuid in either case", () => {
  expect(isUuid("3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b")).toBe(true);
  expect(isUuid("3F2B8C1E-9A4D-4E6F-8B7A-1C2D3E4F5A6B")).toBe(true);
});

test("refuses anything Postgres would reject as a uuid, or that isn't one", () => {
  for (const bad of ["", "c1", "3f2b8c1e9a4d4e6f8b7a1c2d3e4f5a6b", "3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6", "../x"]) {
    expect(isUuid(bad), bad).toBe(false);
  }
});
