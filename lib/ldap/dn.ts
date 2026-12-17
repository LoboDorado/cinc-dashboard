// One spelling for a DN, so DNs from different places compare equal. A DN
// can be written many ways: "CN=Doe\, Jane,OU=Users" as an admin copies it
// from an AD tool, "CN=Doe\2c Jane,OU=Users" as ldapjs writes it, with
// spaces after the commas, or in another case.
import "server-only";
import { parseDN } from "ldapjs";

/**
 * `dn` in ldapjs's spelling: hex escapes, no spaces between components,
 * case kept. Throws if `dn` isn't a DN.
 */
export function canonicalDn(dn: string): string {
  return parseDN(dn.trim()).toString();
}

/**
 * A key that's equal for two spellings of one DN: canonical, then
 * case-folded, since Active Directory compares DNs case-insensitively. A
 * string that isn't a DN is only trimmed and case-folded.
 */
export function dnKey(dn: string): string {
  try {
    return canonicalDn(dn).toLowerCase();
  } catch {
    return dn.trim().toLowerCase();
  }
}

export function sameDn(a: string, b: string): boolean {
  return dnKey(a) === dnKey(b);
}
