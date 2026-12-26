import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import HomePage from "./HomePage";
import ContactPage from "./ContactPage";
import CopyPage from "./CopyPage";
import PricingPage from "./PricingPage";
import PrintableTemplatePage from "./PrintableTemplatePage";
import WhatIsTimeBlockingPage from "./WhatIsTimeBlockingPage";
import GoogleCalendarTimeBlockingPage from "./GoogleCalendarTimeBlockingPage";
import TimeBlockingAppPage from "./TimeBlockingAppPage";
import TimeBlockingMethodPage from "./TimeBlockingMethodPage";
import TimeBlockPlannerPage from "./TimeBlockPlannerPage";
import TimeBlockPlanningPage from "./TimeBlockPlanningPage";
import TimeBlockTemplatePage from "./TimeBlockTemplatePage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/contact/": ContactPage,
  "/cookies/": CopyPage,
  "/pricing/": PricingPage,
  "/printable-template/": PrintableTemplatePage,
  "/what-is-time-blocking/": WhatIsTimeBlockingPage,
  "/google-calendar-time-blocking/": GoogleCalendarTimeBlockingPage,
  "/time-blocking-app/": TimeBlockingAppPage,
  "/time-blocking-method/": TimeBlockingMethodPage,
  "/time-block-planner/": TimeBlockPlannerPage,
  "/time-block-planning/": TimeBlockPlanningPage,
  "/time-block-template/": TimeBlockTemplatePage,
  "/privacy/": CopyPage,
  "/refund/": CopyPage,
  "/terms/": CopyPage,
};

