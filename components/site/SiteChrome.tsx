"use client";

import { usePathname } from "next/navigation";
import { Header, Footer, Brand } from "@/components/Layout";
import type { SiteConfig, Route } from "@/lib/site-config";
import { uiStringsFor } from "@/lib/ui-strings";
import { Analytics } from "@/components/site/Analytics";
import { CheckoutEvents } from "@/components/site/CheckoutEvents";
import { AccountArea } from "@/components/AccountArea";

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
  // The owner keeps a few core links in one header row (Pricing, Template,
  // Method); every other guide and the legal pages fold into the kit's one
  // keyboard-operable More menu, so no label ever wraps mid-word on desktop.
  const core = ["/pricing/", "/printable-template/", "/time-blocking-method/"];
  const navItems = config.nav ?? [];
  const links = navItems
    .filter((item) => core.includes(item.href))
    .map((item) => (
      <a key={item.href} href={item.href} aria-current={isCurrent(item.href, path) ? "page" : undefined}>
        {item.label}
      </a>
    ));
  const extraLinks = navItems
    .filter((item) => !core.includes(item.href))
    .map((item) => (
      <a key={item.href} href={item.href} aria-current={isCurrent(item.href, path) ? "page" : undefined}>
        {item.label}
      </a>
    ));
  return (
    <>
      <Analytics />
      <CheckoutEvents />
      <a className="ss-skip-link" href="#main">Skip to main content</a>
      {/* The kit's Header counts these and folds the extras into its one More menu:
          pass the array itself — a fragment would arrive as one child and defeat the fold. */}
      <Header
      brand={<Brand name={brandName} logo={<img src={config.brandLogo ?? "/brand/logo.svg"} alt="" width={28} height={28} />} />}
      links={links}
      group={{
        label: t.moreGroupLabel,
        links: (
          <>
            {extraLinks}
            <a href="/time-block-template/">Time Block Template</a>
            <a href="/privacy/">Privacy</a>
            <a href="/terms/">Terms</a>
            <a href="/cookies/">Cookies</a>
            <a href="/refund/">Refunds</a>
            <a href="/contact/">Contact</a>
          </>
        ),
      }}
      actions={
        <>
          <AccountArea layout="menu" />
          <a className="ss-header-cta" href="/#plan">
          {t.headerAction}
        </a>
        </>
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
