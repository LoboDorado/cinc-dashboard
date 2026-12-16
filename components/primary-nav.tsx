"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { activeNavHref, NAV } from "@/lib/nav";
import { listPath } from "@/lib/urls";

/** Shared styling for a nav link; `active` gets the current-page treatment. */
function navLinkClass(active: boolean): string {
  return cn(
    "block whitespace-nowrap rounded-md px-3 py-2 text-sm transition-colors",
    active
      ? "bg-primary/15 text-link font-medium"
      : "text-muted hover:bg-surface-2 hover:text-text",
  );
}

/**
 * The section links — one list rendered by both the desktop sidebar and the
 * phone drawer, so the two can't drift apart. A `standalone` NAV entry (see
 * lib/nav.ts) always links to its aggregated, scope-free route; any other
 * entry links under the current org, so it only renders when `server`/`org`
 * are given.
 *
 * Every entry is standalone now, so the list is the same on every page. It
 * used to add the org's Dashboard at the top and its Role grants at the
 * bottom on org pages, which made the sidebar change when someone opened a
 * node from the aggregated Nodes list. The breadcrumb's org link reaches the
 * org's Dashboard, and that page links to its Role grants.
 */
export function PrimaryNavLinks({ server, org }: { server?: string; org?: string }) {
  const pathname = usePathname();
  const base = server && org ? `/servers/${server}/orgs/${org}` : null;
  const items = NAV.filter((item) => item.standalone || base !== null).map((item) => ({
    item,
    href: item.standalone ? listPath(item.slug) : `${base}/${item.slug}`,
  }));
  // One current section, even where one nests under another (Profiles under Compliance).
  const activeHref = activeNavHref(pathname, items.map((i) => i.href));
  return (
    <ul className="space-y-1">
      {items.map(({ item, href }) => {
        const active = href === activeHref;
        return (
          <li key={item.slug}>
            <Link
              href={href}
              aria-current={active ? "page" : undefined}
              className={navLinkClass(active)}
            >
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
