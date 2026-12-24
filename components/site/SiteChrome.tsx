"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { Header, Footer, Brand } from "@/components/Layout";
import type { SiteConfig, Route } from "@/lib/site-config";
import { uiStringsFor } from "@/lib/ui-strings";
import { Analytics } from "@/components/site/Analytics";

// The site's own chrome: one header row (brand left, links grouped close
// together, the main action at the right end) and the footer's columns.
// Both are the layout kit's Header and Footer with this site's words and
// links from lib/site-config.json; the kit mounts SiteEvents on each, so no
// page needs to mount it again.

function isCurrent(href: string, path: string): boolean {
  const a = href.replace(/\/+$/, "") || "/";
  const b = path.replace(/\/+$/, "") || "/";
  return a === b;
}

export function SiteHeader({ config, route, currentPath }: { config: SiteConfig; route?: Route; currentPath?: string }) {
  const pathname = usePathname();
  const path = currentPath ?? pathname ?? route?.path ?? "/";
  const brandName = config.brandName ?? "Time Blocking Planner";
  const t = uiStringsFor(config.language ?? "en");
  // The "More" group is the layout kit's own <details class="ss-header-group">: the
  // whole summary row (label and arrow) opens it natively, and this keeps the open
  // state settled afterwards. A click on a link inside the drop navigates and
  // collapses the drop; a click anywhere else on the page collapses it too. The
  // listener runs in the bubble phase after the click's own target, so the click
  // that opens the group (on its summary, which is inside the group) is never
  // treated as an outside click and cannot close it in the same tick. Only the
  // desktop group is touched; the mobile drawer (ss-header-menu) is left alone.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest<HTMLAnchorElement>(".ss-header-drop a[href]");
      document.querySelectorAll<HTMLDetailsElement>("details.ss-header-group").forEach((group) => {
        if (!group.open) return;
        // A link inside this group's drop: let the navigation go through, then collapse.
        if (link && group.contains(link)) {
          group.open = false;
          return;
        }
        // The summary (which opens and closes it natively) and the drop itself are inside the group.
        if (group.contains(target)) return;
        group.open = false;
      });
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  const links = (config.nav ?? []).map((item) => (
    <a key={item.href} href={item.href} aria-current={isCurrent(item.href, path) ? "page" : undefined}>
      {item.label}
    </a>
  ));
  return (
    <>
      <Analytics />
      <a className="ss-skip-link" href="#main">Skip to main content</a>
      <Header
      brand={<Brand name={brandName} logo={<img src={config.brandLogo ?? "/brand/logo.svg"} alt="" width={28} height={28} />} />}
      links={<>{links}</>}
      group={{
        label: t.moreGroupLabel,
        links: (
          <>
            <a href="/privacy/">Privacy</a>
            <a href="/terms/">Terms</a>
            <a href="/cookies/">Cookies</a>
            <a href="/refund/">Refunds</a>
            <a href="/contact/">Contact</a>
          </>
        ),
      }}
      actions={
        <a className="ss-header-cta" href="/#plan">
          {t.headerAction}
        </a>
      }
    />
    </>
  );
}

export function SiteFooter({ config }: { config: SiteConfig }) {
  const groups = config.footerGroups ?? [];
  return (
    <>
      <Analytics />
      <Footer
      smallprint={
        <>
          <p>{config.footerNote ?? ""}</p>
          <p>
            © {new Date().getFullYear()} {config.brandName ?? "Time Blocking Planner"}
          </p>
        </>
      }
    >
      {groups.map((group) => (
        <div key={group.title}>
          <h3>{group.title}</h3>
          <ul>
            {group.links.map((link) => (
              <li key={link.href}>
                <a href={link.href}>{link.label}</a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </Footer>
    </>
  );
}
