import { chromium, webkit } from "playwright";

const URL = process.env.SHIPSITE_URL || "http://localhost:4173";
const BROWSER = process.env.SHIPSITE_BROWSER || "chromium";
const routes = ["/", "/printable-template/", "/pricing/", "/privacy/", "/contact/", "/terms/", "/cookies/", "/refund/"];

const results = { controls: [], downloads: [], share: { ok: true, detail: "no share feature" }, overflow: [], consoleErrors: [], failedRequests: [] };
let failed = false;
const ok = (name, cond, detail) => {
  results.controls.push({ name, ok: !!cond, detail });
  if (!cond) failed = true;
};

function track(page, tag) {
  page.on("console", (m) => { if (m.type() === "error" && !/Report Only|report-only/.test(m.text())) results.consoleErrors.push(`${tag}: ${m.text().slice(0, 160)}`); });
  page.on("requestfailed", (r) => { if (r.url().startsWith(URL)) results.failedRequests.push(`${tag}: ${r.url().slice(0, 120)}`); });
  page.on("response", (r) => { if (r.url().startsWith(URL) && r.status() >= 400) results.failedRequests.push(`${tag}: ${r.status()} ${r.url().slice(0, 120)}`); });
}

async function planDay(page) {
  // Two real tasks that fit plus one that cannot, and one fixed appointment.
  await page.fill("#tbp-task-title", "Write report");
  await page.fill("#tbp-task-duration", "90");
  await page.click(".tbp-row-task .tbp-add");
  await page.fill("#tbp-task-title", "Answer email");
  await page.fill("#tbp-task-duration", "30");
  await page.click(".tbp-row-task .tbp-add");
  await page.fill("#tbp-task-title", "Deep-dive audit");
  await page.fill("#tbp-task-duration", "480");
  await page.click(".tbp-row-task .tbp-add");
  await page.fill("#tbp-fixed-title", "Team standup");
  await page.fill("#tbp-fixed-start", "10:00");
  await page.fill("#tbp-fixed-end", "10:30");
  await page.click(".tbp-add-fixed");
  const btn = page.locator('[data-jtbd-action="plan-day"]');
  ok("plan-ready-label", (await btn.textContent()) !== "", `label: ${(await btn.textContent()).trim()}`);
  await btn.click();
  await page.waitForSelector('[data-tool-output] .tbp-block');
  const blocks = await page.locator('[data-tool-output] .tbp-block').count();
  ok("plan-runs", blocks > 0, `${blocks} blocks in data-tool-output`);
  const status = await page.locator(".tbp-status").textContent();
  ok("status-reports", /placed|fit/.test(status || ""), status.trim().slice(0, 80));
  const unscheduled = await page.locator(".tbp-unscheduled li").count();
  ok("overflow-stays-visible", unscheduled >= 1, `${unscheduled} unscheduled task(s) listed`);
  return blocks;
}

async function coreFlow(page, tag) {
  await page.goto(URL + "/", { waitUntil: "networkidle" });
  // Not-ready state answers instead of being dead.
  const btn = page.locator('[data-jtbd-action="plan-day"]');
  ok(`${tag}: not-ready-aria`, (await btn.getAttribute("aria-disabled")) === "true", `aria-disabled, label "${(await btn.textContent()).trim()}"`);
  // The not-ready button is aria-disabled (it answers by pointing at the empty
  // input), so Playwright's actionability check refuses it: press it hard.
  await btn.click({ force: true });
  await page.waitForTimeout(200);
  const errStatus = await page.locator(".tbp-status").textContent();
  ok(`${tag}: empty-press-answers`, (errStatus || "").trim().length > 0, errStatus.trim().slice(0, 60));
  await planDay(page);
  // Keyboard: arrow moves a task 15 min; Delete returns it to the inbox.
  const block = page.locator('[data-tool-output] .tbp-task').first();
  const before = await block.getAttribute("aria-label");
  await block.focus();
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(150);
  const after = await page.locator('[data-tool-output] .tbp-task').first().getAttribute("aria-label");
  ok(`${tag}: keyboard-move`, before !== after, `${before} -> ${after}`);
  await page.keyboard.press("Delete");
  await page.waitForTimeout(150);
  const delStatus = await page.locator(".tbp-status").textContent();
  ok(`${tag}: delete-unschedules`, /inbox/.test(delStatus || ""), delStatus.trim().slice(0, 60));
  // Inline start-time edit moves the block.
  const start = page.locator('[data-tool-output] [data-block-start]').first();
  await start.fill("14:30");
  await start.press("Enter");
  await page.waitForTimeout(150);
  const moved = await page.locator('[data-tool-output] .tbp-task').first().getAttribute("aria-label");
  ok(`${tag}: start-edit`, /14:30/.test(moved || ""), moved);
  // Pointer drag moves a task block.
  const drag = page.locator('[data-tool-output] .tbp-task').first();
  const box = await drag.boundingBox();
  if (box) {
    const label0 = await drag.getAttribute("aria-label");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 48, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    const label1 = await page.locator('[data-tool-output] .tbp-task').first().getAttribute("aria-label");
    ok(`${tag}: pointer-drag`, label0 !== label1, `${label0} -> ${label1}`);
  } else ok(`${tag}: pointer-drag`, false, "no bounding box");
  // Sample day loads a full plan.
  await page.click('text=Try a sample day');
  await page.waitForTimeout(200);
  const sampleBlocks = await page.locator('[data-tool-output] .tbp-block').count();
  ok(`${tag}: sample-day`, sampleBlocks >= 2, `${sampleBlocks} sample blocks`);
  // Print wiring: both sheets reach window.print.
  await page.evaluate(() => { window.__prints = 0; window.print = () => { window.__prints++; }; });
  for (const nth of [0, 1]) {
    const btn = page.locator('.tbp-print-actions button').nth(nth);
    await btn.scrollIntoViewIfNeeded();
    await page.waitForTimeout(120);
    await btn.click();
  }
  const prints = await page.evaluate(() => window.__prints);
  ok(`${tag}: print`, prints === 2, `window.print called ${prints}x`);
  // State persists across a reload.
  await page.reload({ waitUntil: "networkidle" });
  const restored = await page.locator('[data-tool-output] .tbp-block').count();
  ok(`${tag}: persistence`, restored >= 2, `${restored} blocks restored after reload`);
}

async function phoneFlow(browser) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  track(page, "phone");
  page.addInitScript(() => { delete Navigator.prototype.gpu; });
  await coreFlow(page, "phone");
  for (const r of routes) {
    await page.goto(URL + r, { waitUntil: "networkidle" });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (over > 2) results.overflow.push(`${r}: +${over}px`);
    const toolVisible = r === "/" ? await page.locator('[data-jtbd-action="plan-day"]').boundingBox() : null;
    if (r === "/") ok("phone-tool-first-screen", toolVisible && toolVisible.y < 844, `plan button at y=${Math.round(toolVisible?.y ?? -1)}`);
  }
  await ctx.close();
}

if (BROWSER === "chromium") {
  const browser = await chromium.launch();
  // Every route answers.
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  track(page, "desktop");
  for (const r of routes) {
    const resp = await page.goto(URL + r, { waitUntil: "networkidle" });
    ok(`route ${r}`, resp && resp.status() === 200, `status ${resp && resp.status()}`);
  }
  await coreFlow(page, "desktop");
  // First screen holds the whole loop after a run.
  await page.goto(URL + "/", { waitUntil: "networkidle" });
  await planDay(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(100);
  const folds = await page.evaluate(() => {
    const ids = ['[data-tool-input="tasktitle"]', '[data-jtbd-action="plan-day"]', "[data-tool-output]", '[data-tool-output] [data-block-start]', ".tbp-print-actions"];
    return ids.map((s) => { const el = document.querySelector(s); return { s, bottom: el ? Math.round(el.getBoundingClientRect().bottom) : -1 }; });
  });
  for (const f of folds.slice(0, 4)) ok(`first-screen ${f.s}`, f.bottom > 0 && f.bottom <= 900, `bottom ${f.bottom}px (viewport 900)`);
  // Contact form stores a message.
  await page.goto(URL + "/contact/", { waitUntil: "networkidle" });
  await page.fill('textarea[name="message"]', "Verify-live test: please ignore.");
  await page.fill('input[name="email"]', "verify-live@example.com");
  await page.click('[data-shipsite-contact] button[type="submit"]');
  await page.waitForTimeout(2500);
  const cstatus = await page.locator('[data-shipsite-status]').textContent();
  ok("contact-form", /was stored|is stored/i.test(cstatus || ""), (cstatus || "").trim().slice(0, 80));
  // Pricing: the native billing radios switch the visible plans and prices.
  await page.goto(URL + "/pricing/", { waitUntil: "networkidle" });
  const yearly = page.getByRole("radio", { name: "Yearly", exact: true });
  const monthly = page.getByRole("radio", { name: "Monthly", exact: true });
  // The kit's billing toggle is a segmented control: its radio inputs are the
  // controls, and a visitor clicks the visible label that covers the input.
  const yearLabel = page.locator('.ss-periods label', { hasText: 'Yearly' }).first();
  const monthLabel = page.locator('.ss-periods label', { hasText: 'Monthly' }).first();
  const hasToggle = (await yearLabel.count()) + (await monthLabel.count()) + (await yearly.count()) + (await monthly.count());
  ok("pricing-toggle", (await yearly.count()) + (await monthly.count()) === 2, `${hasToggle} billing toggle controls`);
  if (hasToggle === 4) {
    await yearLabel.click();
    await page.waitForTimeout(450);
    const yearlyPlans = page.locator('.ss-plan[data-billing="year"]:visible');
    const yearlyPrices = await yearlyPlans.locator('.ss-plan-amount').allTextContents();
    ok("pricing-yearly-result", await yearlyPlans.count() === 2 && yearlyPrices.includes("$5") && yearlyPrices.includes("$8.33"), yearlyPrices.join(" | "));
    await monthLabel.click();
    await page.waitForTimeout(450);
    const monthlyPlans = page.locator('.ss-plan[data-billing="month"]:visible');
    const monthlyPrices = await monthlyPlans.locator('.ss-plan-amount').allTextContents();
    ok("pricing-monthly-result", await monthlyPlans.count() === 2 && monthlyPrices.includes("$6") && monthlyPrices.includes("$10"), monthlyPrices.join(" | "));
  }
  const prices = await page.locator('[class*="price" i]').count();
  ok("pricing-prices", prices >= 3, `${prices} price elements visible`);
  const freeLink = await page.locator('a[href="/"]').filter({ hasText: /planner|free/i }).count();
  ok("pricing-free-cta", freeLink >= 1, `${freeLink} free-planner CTA`);
  await ctx.close();
  await phoneFlow(browser);
  await browser.close();
} else {
  const browser = await webkit.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  track(page, "webkit");
  await coreFlow(page, "webkit");
  await browser.close();
}

results.consoleErrors = [...new Set(results.consoleErrors)].slice(0, 8);
results.failedRequests = [...new Set(results.failedRequests)].slice(0, 8);
if (results.overflow.length) failed = true;
if (results.consoleErrors.length) failed = true;
if (results.failedRequests.length) failed = true;
console.log("VERIFY_LIVE " + JSON.stringify(results));
process.exit(failed ? 1 : 0);
