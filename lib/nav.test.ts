import { expect, test } from "vitest";
import { activeNavHref, NAV } from "./nav";

test("Profiles is a standalone section at /compliance/profiles, right after Compliance", () => {
  const i = NAV.findIndex((n) => n.label === "Profiles");
  expect(NAV[i]).toEqual({ label: "Profiles", slug: "compliance/profiles", standalone: true });
  expect(NAV[i - 1].slug).toBe("compliance");
});

test("every slug is unique", () => {
  expect(new Set(NAV.map((n) => n.slug)).size).toBe(NAV.length);
});

const HREFS = ["/nodes", "/compliance", "/compliance/profiles"];

test("the longest matching href wins, so a nested section isn't shadowed by its parent", () => {
  expect(activeNavHref("/compliance/profiles", HREFS)).toBe("/compliance/profiles");
  expect(activeNavHref("/compliance/profiles/anything", HREFS)).toBe("/compliance/profiles");
  expect(activeNavHref("/compliance", HREFS)).toBe("/compliance");
});

test("a match is the href itself or a path below it, never a longer name sharing its prefix", () => {
  expect(activeNavHref("/nodes/web01", HREFS)).toBe("/nodes");
  expect(activeNavHref("/nodesx", HREFS)).toBeNull();
  expect(activeNavHref("/", HREFS)).toBeNull();
});
