/**
 * The object sections, shared by the sidebar nav and the ⌘K palette.
 * `standalone` marks a section that has already moved to an aggregated,
 * scope-free list (e.g. `/roles`) — the rest still live under
 * `/servers/<server>/orgs/<org>/<slug>` until they're migrated too. A slug
 * may nest under another (`compliance/profiles`); see activeNavHref.
 */
export const NAV: { label: string; slug: string; standalone?: boolean }[] = [
  { label: "Nodes", slug: "nodes", standalone: true },
  { label: "Roles", slug: "roles", standalone: true },
  { label: "Environments", slug: "environments", standalone: true },
  { label: "Data Bags", slug: "data_bags", standalone: true },
  { label: "Members", slug: "members", standalone: true },
  { label: "Cookbooks", slug: "cookbooks", standalone: true },
  { label: "Policies", slug: "policies", standalone: true },
  { label: "Clients", slug: "clients", standalone: true },
  { label: "Compliance", slug: "compliance", standalone: true },
  { label: "Profiles", slug: "compliance/profiles", standalone: true },
];

/**
 * Which of `hrefs` is the current section for `pathname`: the longest one
 * that is `pathname` itself or a path below it. Longest, so that on
 * /compliance/profiles only Profiles is current, not Compliance too; at a
 * segment boundary, so /nodes doesn't claim /nodesx. Null if none matches.
 */
export function activeNavHref(pathname: string, hrefs: readonly string[]): string | null {
  let best: string | null = null;
  for (const href of hrefs) {
    const matches = pathname === href || pathname.startsWith(href.endsWith("/") ? href : `${href}/`);
    if (matches && (best === null || href.length > best.length)) best = href;
  }
  return best;
}
