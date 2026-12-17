// @vitest-environment node
import { expect, test } from "vitest";
import { canonicalDn, dnKey, sameDn } from "./dn";

test("canonicalDn writes one spelling: hex escapes, no spaces between components, case kept", () => {
  expect(canonicalDn(" CN=Doe\\, Jane, OU=Users,DC=example,DC=com ")).toBe("CN=Doe\\2c Jane,OU=Users,DC=example,DC=com");
  expect(canonicalDn("CN=Doe\\2C Jane,OU=Users,DC=example,DC=com")).toBe("CN=Doe\\2c Jane,OU=Users,DC=example,DC=com");
  expect(() => canonicalDn("Dashboard_Users")).toThrow();
});

test("sameDn: equal for two spellings or cases of one DN, and not for different DNs", () => {
  expect(sameDn("CN=Doe\\, Jane,OU=Users,DC=example,DC=com", "cn=doe\\2c jane, ou=users, dc=EXAMPLE, dc=com")).toBe(true);
  expect(sameDn("CN=Doe\\, Jane,OU=Users,DC=example,DC=com", "CN=Doe,OU=Users,DC=example,DC=com")).toBe(false);
  expect(dnKey("  Not A DN ")).toBe("not a dn");
});
