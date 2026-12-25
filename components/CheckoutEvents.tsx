"use client";

import { useEffect } from "react";
import { attachCheckoutTracking } from "../lib/checkout-events";

/** Mounts the document-level checkout_started / checkout_error delegation once. */
export default function CheckoutEvents() {
  useEffect(() => attachCheckoutTracking(document), []);
  return null;
}
