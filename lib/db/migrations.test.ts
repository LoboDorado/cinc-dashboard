// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

const DIR = join(__dirname, "migrations");
const files = readdirSync(DIR)
  .filter((f) => f.endsWith(".sql"))
  .sort();

/** The SQL with -- comments removed, so prose about serial columns doesn't count. */
function sqlOf(file: string): string {
  return readFileSync(join(DIR, file), "utf8").replace(/--.*$/gm, "");
}

test("migrations are numbered in sequence, as scripts/migrate.mjs applies them in name order", () => {
  files.forEach((f, i) => expect(f).toMatch(new RegExp(`^${String(i + 1).padStart(4, "0")}_[a-z0-9_]+\\.sql$`)));
});

// Production runs on an HCP Postgres whose application role can't be granted
// USAGE or UPDATE on a sequence, so a default that calls nextval() fails every
// insert (0009 fixed audit_log for exactly this). Identity columns and uuids
// need no sequence privilege. 0001-0008 predate the rule; 0008 still creates
// audit_log with a bigserial that 0009 converts.
test("no migration after 0009 uses a serial column or calls nextval()", () => {
  const later = files.filter((f) => f >= "0010");
  expect(later.length).toBeGreaterThan(0);
  for (const f of later) {
    expect(sqlOf(f), f).not.toMatch(/\b(small|big)?serial\b|\bnextval\s*\(/i);
  }
});

test("0010 creates profile_publisher_grants keyed by uuid, unique per account, collector and namespace", () => {
  const sql = sqlOf("0010_profile_publisher_grants.sql").replace(/\s+/g, " ");
  expect(sql).toMatch(/CREATE TABLE profile_publisher_grants/);
  expect(sql).toMatch(/id uuid PRIMARY KEY DEFAULT gen_random_uuid\(\)/);
  expect(sql).toMatch(/dashboard_account_id uuid NOT NULL REFERENCES dashboard_accounts\(id\) ON DELETE CASCADE/);
  expect(sql).toMatch(/collector_id uuid NOT NULL REFERENCES registered_collectors\(id\) ON DELETE CASCADE/);
  expect(sql).toMatch(/granted_by uuid REFERENCES dashboard_accounts\(id\) ON DELETE SET NULL/);
  expect(sql).toMatch(/UNIQUE \(dashboard_account_id, collector_id, namespace\)/);
});
