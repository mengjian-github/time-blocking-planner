// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: a tool's labels, buttons, placeholders, progress and result
// states, error messages and their fixes, aria-labels, the header's and the
// footer's own words. A component never writes a sentence inline.
//
// How a page uses it: the page (a server component) knows its language
// (the resolved locale's code, or siteConfig.language) and passes
// `uiStringsFor(language)` to its "use client" tool as a prop; the tool
// renders `t.someKey`. This module imports nothing, so a client component
// that does import it ships only these strings, never lib/site-config.json.
// A new language is then a data change: add its entry below and its pages
// under /{code}/, and no component changes.

/** Every string the site's code uses, in the primary language. */
const primary = {
  // Header / footer chrome
  menuLabel: "Menu",
  moreGroupLabel: "More",
  headerAction: "Plan today",
  footerContactTitle: "Contact",
  skipToTool: "Skip to the planner",

  // Day planner tool
  plannerLabel: "Day planner",
  dateLabel: "Date",
  dayStartLabel: "Day starts",
  dayEndLabel: "Day ends",
  fixedTitleLabel: "What is it",
  fixedTypeLabel: "Type",
  fixedStartLabel: "Starts",
  fixedEndLabel: "Ends",
  fixedTypeAppointment: "Appointment",
  fixedTypeBreak: "Break",
  addFixed: "Add fixed block",
  fixedEmpty: "No fixed blocks yet. Add the appointments and breaks that hold their time.",
  fixedLegend: "Fixed for the day",
  moreOptionsLabel: "More options — fixed blocks for the day",
  taskTitleLabel: "Task",
  taskDurationLabel: "Estimate (minutes)",
  taskPriorityLabel: "Priority",
  addTask: "Add task",
  taskLegend: "Task inbox",
  taskEmpty: "Add a task with an estimate to begin.",
  planAction: "Plan my day",
  planNotReady: "Add a task first",
  planHint: "Type a task and its estimate, then press Add task.",
  timelineLabel: "Timeline",
  unscheduledTitle: "Unscheduled — doesn't fit today",
  unscheduledEmpty: "Everything fits in the day as planned.",
  totalPlanned: "Planned",
  totalUnscheduled: "Left over",
  printBlank: "Print blank template",
  printPlan: "Print day plan / PDF",
  errorDuration: "Enter 5 to 480 minutes for the estimate.",
  errorMissingTitle: "Give the task a name first.",
  errorMissingFixed: "Give the fixed block a name and a start and end time.",
  errorFixedTimes: "The fixed block must end after it starts, inside the day.",
  errorPlanNeedsTask: "Add a task with an estimate first.",
  plannedFor: "Plan for",
  keyboardHint: "Arrow keys move a selected block by 15 minutes; Delete sends it back to the inbox.",
  ariaMoveBlock: "Arrow keys move this block; Delete unschedules it.",
  ariaRemoveTask: "Remove task",
  ariaRemoveFixed: "Remove fixed block",
  priorityHigh: "High",
  priorityMedium: "Medium",
  priorityLow: "Low",
  printSheetTitle: "Day plan",
  printBlankTitle: "Blank day template",
  printFixedColumn: "Time",
  printPlanColumn: "What",
  printNotes: "Notes",
  printFooter: "Made with Time Blocking Planner — nothing left your device.",
  printUnscheduledHeading: "Carry over",
  contactStatusSending: "Sending…",
  contactStatusSent: "Thanks — your message is stored. We reply by email.",
  contactStatusFailed: "That didn't go through. Check the fields and try again.",
  syncSaveState: "Saved in this browser",
  sampleLabel: "Try a sample day",
  sampleCredit: "Sample day: a dentist appointment plus one report task, invented for this demo.",
  sampleDone: "Sample loaded — edit any block or add your own tasks.",
  // Upgrade cards (Paywall): words only; the button, terms and link come from the pricing contract.
  paywallButton: "Turn on Sync",
  paywallResultTitle: "Your day is planned. Keep every day of it.",
  paywallBullets: "Your day is ready on every device you use|Automatic backup protects your plans if this device fails|Sync across up to 3 devices with 90 days of history",
  paywallExportTitle: "Take this plan with you — and keep its history",
  paywallResultWorkaround: "Planning, editing and printing stay free either way.",
  paywallLimitTitle: "Some tasks didn't fit today — Sync keeps every plan on every device",
  paywallLimitFreeLabel: "This device (local)",
  paywallLimitPaidLabel: "3 synced devices",
  paywallLimitWorkaround: "Without sync, plans still save in this browser.",
} satisfies Record<string, string>;

export type UiStringKey = keyof typeof primary;
export type UiStrings = Record<UiStringKey, string>;

/** Each secondary language, keyed by its locale code ("es", "pt"). Written
 * for that market, not translated word for word: its examples, units and
 * genres are the ones its visitors know. A key left out shows the primary
 * text, which QA reports on that locale's pages. */
const translations: Record<string, Partial<UiStrings>> = {
};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own } as UiStrings;
}

/** Fill "{name}" slots: formatMessage(t.toolErrorTooLarge, { limit: "50 MB" }). */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}

/** A number as this language writes it (1,234.5 or 1.234,5). */
export function formatNumber(value: number, language: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(language || "en", options).format(value);
}

/** A price in its own currency, as this language writes it (R$ 29,90, 9,99 €). */
export function formatPrice(amount: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language || "en", { style: "currency", currency }).format(amount);
}
