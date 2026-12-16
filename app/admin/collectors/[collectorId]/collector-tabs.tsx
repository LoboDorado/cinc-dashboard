"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/** Links between one collector's admin pages, styled like ScopedAdminNav; the settings page matches only exactly. */
export function CollectorTabs({ collectorId }: { collectorId: string }) {
  const pathname = usePathname();
  const base = `/admin/collectors/${collectorId}`;
  const tabs = [
    { label: "Settings", href: base, exact: true },
    { label: "API keys", href: `${base}/keys`, exact: false },
    { label: "Namespaces", href: `${base}/namespaces`, exact: false },
    { label: "Profile publishers", href: `${base}/publishers`, exact: false },
    { label: "Retention", href: `${base}/retention`, exact: false },
  ];
  return (
    <nav aria-label="Collector sections" className="flex flex-wrap gap-1 border-b border-border pb-2">
      {tabs.map((t) => {
        const active = t.exact ? pathname === t.href : pathname === t.href || pathname.startsWith(`${t.href}/`);
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "rounded-md px-3 py-1.5 text-sm transition-colors",
              active ? "bg-primary/15 text-link font-medium" : "text-muted hover:bg-surface-2 hover:text-text",
            )}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
