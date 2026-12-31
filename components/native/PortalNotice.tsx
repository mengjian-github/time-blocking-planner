"use client";

import { useEffect, useState } from "react";

/**
 * A visitor sent back from the billing portal without reaching it (no
 * subscription on this account, sign-in not available, or the portal itself
 * failed) would otherwise land on the pricing page with no explanation.
 * Say why, next to the control they used.
 */
const MESSAGES: Record<string, string> = {
  nosub: "This account has no active subscription. Sign in with the Google account that holds the subscription to manage it.",
  signin: "Sign-in is not available right now, so the billing portal could not be opened. Please try again later.",
  unavailable: "The billing portal could not be opened just now. Please try again in a moment.",
};

export default function PortalNotice() {
  const [state, setState] = useState<string | null>(null);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("portal");
    if (value && MESSAGES[value]) setState(value);
  }, []);

  if (!state) return null;

  return (
    <p className="ss-smallprint" role="status">
      {MESSAGES[state]}
    </p>
  );
}
