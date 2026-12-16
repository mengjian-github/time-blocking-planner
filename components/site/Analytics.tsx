"use client";

import { useEffect } from "react";
import { siteConfig } from "@/lib/site-config";

// The site's own analytics loader. Renders nothing; on the production build
// only it reads the owner's tags from lib/site-config.json (analyticsTags,
// kept current by Shipsite) and appends each vendor's script to <head>. The
// vendors' bootstrap lines are ordinary code in this effect, never script
// text. Preview builds (and any non-production compile) load nothing.
export function Analytics(): null {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    const w = window as any;
    // Header and footer both mount this; one loads.
    if (w.__siteAnalyticsLoaded) return;
    w.__siteAnalyticsLoaded = true;
    const tags = siteConfig.analyticsTags ?? {};
    const add = (src: string, attrs: Record<string, string> = {}) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      for (const [name, value] of Object.entries(attrs)) script.setAttribute(name, value);
      document.head.appendChild(script);
    };
    const ga4 = typeof tags.ga4 === "string" ? tags.ga4.trim() : "";
    if (ga4) {
      w.dataLayer = w.dataLayer || [];
      w.gtag = function () {
        w.dataLayer.push(arguments);
      };
      w.gtag("js", new Date());
      w.gtag("config", ga4);
      add(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga4)}`);
    }
    const clarity = typeof tags.clarity === "string" ? tags.clarity.trim() : "";
    if (clarity) {
      w.clarity =
        w.clarity ||
        function (...args: unknown[]) {
          (w.clarity.q = w.clarity.q || []).push(args);
        };
      add(`https://www.clarity.ms/tag/${encodeURIComponent(clarity)}`);
    }
    const gtm = typeof tags.gtm === "string" ? tags.gtm.trim() : "";
    if (gtm) {
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      add(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(gtm)}`);
    }
    const cloudflare = typeof tags.cloudflare === "string" ? tags.cloudflare.trim() : "";
    if (cloudflare) {
      add("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: cloudflare }),
      });
    }
    const plausible = tags.plausible;
    if (plausible?.src && plausible?.domain) {
      add(plausible.src, { "data-domain": plausible.domain });
    }
  }, []);
  return null;
}
