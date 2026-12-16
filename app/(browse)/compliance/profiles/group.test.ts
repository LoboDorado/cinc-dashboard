import { expect, test } from "vitest";
import type { CollectorNamespace, CollectorProfileVersion } from "@/lib/collector/library";
import { formatBytes, formatUploadedAt, groupLibrary } from "./group";

function ns(name: string, description = ""): CollectorNamespace {
  return { id: name, org: "acme", name, description, createdBy: "", createdAt: "" };
}

function pv(namespace: string, name: string, version: string, extra: Partial<CollectorProfileVersion> = {}) {
  return {
    id: `${namespace}/${name}/${version}`,
    org: "acme",
    namespace,
    name,
    version,
    title: "",
    summary: "",
    maintainer: "",
    sha256: "0".repeat(64),
    sizeBytes: 1,
    metadata: {},
    uploadedBy: "key-1",
    uploadedByUser: "anna",
    uploadedAt: "2026-12-11T15:00:00Z",
    ...extra,
  } satisfies CollectorProfileVersion;
}

test("groups versions under namespace then profile, highest version first by number", () => {
  const groups = groupLibrary(
    [ns("security", "Baselines"), ns("app")],
    [
      pv("security", "cis-rhel9", "1.9.0"),
      pv("security", "cis-rhel9", "1.10.0", { title: "CIS RHEL 9", summary: "newest" }),
      pv("security", "base", "0.1.0"),
      pv("app", "web", "2.0.0"),
    ],
  );

  expect(groups.map((g) => g.name)).toEqual(["app", "security"]);
  const security = groups[1];
  expect(security.description).toBe("Baselines");
  expect(security.profiles.map((p) => p.name)).toEqual(["base", "cis-rhel9"]);
  const cis = security.profiles[1];
  expect(cis.versions.map((v) => v.version)).toEqual(["1.10.0", "1.9.0"]);
  expect(cis).toMatchObject({ title: "CIS RHEL 9", summary: "newest" });
});

test("an empty namespace is kept, and versions in an unlisted namespace still show", () => {
  const groups = groupLibrary([ns("empty")], [pv("orphan", "x", "1.0.0")]);

  expect(groups.map((g) => [g.name, g.profiles.length])).toEqual([
    ["empty", 0],
    ["orphan", 1],
  ]);
});

test("versions equal by number fall back to the newest upload first", () => {
  const [group] = groupLibrary(
    [ns("security")],
    [
      pv("security", "p", "1.0.0-rc1", { uploadedAt: "2026-12-01T00:00:00Z" }),
      pv("security", "p", "1.0.0", { uploadedAt: "2026-12-02T00:00:00Z" }),
    ],
  );
  expect(group.profiles[0].versions.map((v) => v.version)).toEqual(["1.0.0", "1.0.0-rc1"]);
});

test("formatBytes uses binary units", () => {
  expect(formatBytes(512)).toBe("512 B");
  expect(formatBytes(48213)).toBe("47.1 KiB");
  expect(formatBytes(64 * 1024 * 1024)).toBe("64.0 MiB");
});

test("formatUploadedAt is UTC and stable, whatever the server's time zone", () => {
  expect(formatUploadedAt("2026-12-11T15:04:05.123Z")).toBe("2026-12-11 15:04 UTC");
  expect(formatUploadedAt("not a date")).toBe("not a date");
});
