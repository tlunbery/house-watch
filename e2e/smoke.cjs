// End-to-end smoke test: builds nothing itself (run `npm run build` first), starts `wrangler dev`
// on a throwaway local database, and walks the main flows on an iPhone-sized screen.
// Run: npm run e2e
const { spawn, execSync } = require("node:child_process");
const { rmSync, mkdirSync } = require("node:fs");
const path = require("node:path");
const { chromium, devices } = require("playwright");

const ROOT = path.join(__dirname, "..");
const PORT = 8788;
const BASE = `http://localhost:${PORT}`;
const PERSIST = path.join(ROOT, ".wrangler", "e2e");
const SHOTS = path.join(ROOT, "docs", "screenshots");
const PASSWORD = "e2e-pass";

async function shot(page, name) {
  await page.locator(".toast").waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
  await page.screenshot({ path: path.join(SHOTS, name) });
}

async function stat(page, label) {
  return (await page.locator(".stat", { has: page.locator(".stat-label", { hasText: new RegExp("^" + label + "$") }) }).locator(".stat-value").textContent()).trim();
}

async function waitStat(page, label, want) {
  await page.waitForFunction(([l, w]) => [...document.querySelectorAll(".stat")].some((s) =>
    s.querySelector(".stat-label")?.textContent === l && s.querySelector(".stat-value")?.textContent === w), [label, want], { timeout: 8000 })
    .catch(() => {});
  return stat(page, label);
}

function assert(cond, msg) {
  if (!cond) throw new Error("Assertion failed: " + msg);
  console.log("  ✓ " + msg);
}

async function waitForServer(proc) {
  for (let i = 0; i < 120; i++) {
    if (proc.exitCode !== null) throw new Error("wrangler dev exited early");
    try {
      const r = await fetch(BASE + "/api/push/key");
      if (r.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("wrangler dev did not start");
}

async function main() {
  rmSync(PERSIST, { recursive: true, force: true });
  mkdirSync(SHOTS, { recursive: true });
  execSync(`npx wrangler d1 migrations apply house-watch --local --persist-to ${PERSIST}`, { cwd: ROOT, stdio: "ignore", env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" } });

  const vapid = execSync("node scripts/gen-vapid.mjs", { cwd: ROOT }).toString().trim().split("\n").map((l) => l.split("="));
  const vars = [["APP_PASSWORD", PASSWORD], ["SESSION_SECRET", "e2e-session-secret"], ["VAPID_SUBJECT", "mailto:e2e@example.com"], ...vapid]
    .flatMap(([k, v]) => ["--var", `${k}:${v}`]);
  const server = spawn("npx", ["wrangler", "dev", "--port", String(PORT), "--persist-to", PERSIST, "--test-scheduled", ...vars], {
    cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], detached: true, env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" },
  });
  let serverLog = "";
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));

  const browser = await chromium.launch();
  const errors = [];
  try {
    await waitForServer(server);
    const ctx = await browser.newContext({ ...devices["iPhone 13"], timezoneId: "America/New_York", permissions: ["notifications"] });
    const page = await ctx.newPage();
    page.on("console", (m) => m.type() === "error" && !/401|Failed to load resource/.test(m.text()) && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(String(e.stack || e)));

    console.log("Sign in");
    await page.goto(BASE + "/");
    await page.getByLabel("Password").fill("wrong");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByText("Wrong password").waitFor();
    assert(true, "wrong password is rejected");
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByRole("heading", { name: "Today" }).first().waitFor();
    assert(await page.getByText("Add your first house").isVisible(), "empty home invites adding a house");

    console.log("Add a house");
    await page.getByRole("link", { name: "Add a house" }).click();
    await page.getByLabel("Name").fill("Smith Cottage");
    await page.getByLabel("Address").fill("12 Lake Rd, Millbrook");
    await page.getByLabel("Owner", { exact: true }).fill("Dana Smith");
    await page.getByLabel("Owner's phone").fill("555-0142");
    await page.getByLabel("Access notes").fill("Key under the blue pot. Alarm 4471.");
    await page.getByRole("button", { name: "Add house" }).click();
    await page.getByRole("heading", { name: "Smith Cottage" }).waitFor();
    assert(await page.getByText("Key under the blue pot").isVisible(), "access notes shown on the house page");

    console.log("Check in, undo, past check-in, mark paid");
    page.on("dialog", (d) => d.accept());
    await page.getByRole("button", { name: "Check in · $30" }).click();
    await page.getByText("Checked in · $30 added").waitFor();
    assert(await waitStat(page, "Owed", "$30") === "$30", "check-in adds $30 to Owed");
    await page.locator(".toast").waitFor({ state: "detached", timeout: 8000 });
    await page.getByRole("button", { name: "Check in · $30" }).click();
    await page.getByText("Checked in · $30 added").waitFor();
    assert(await waitStat(page, "Owed", "$60") === "$60", "a second check-in the same day counts too");
    await page.getByRole("button", { name: "Undo" }).click();
    assert(await waitStat(page, "Owed", "$30") === "$30", "Undo removes exactly one check-in");

    await page.getByRole("link", { name: "Add past check-in" }).click();
    await page.getByLabel("Time", { exact: true }).fill("08:00");
    await page.getByLabel("What did you do?").fill("Fixed gutter");
    await page.getByRole("button", { name: "Save" }).click();
    await page.locator(".note", { hasText: "Fixed gutter" }).waitFor();
    assert(await waitStat(page, "Owed", "$60") === "$60" && await stat(page, "All time") === "$60", "past check-in adds to Owed and All time");

    await page.getByRole("button", { name: "Mark paid" }).click();
    assert(await waitStat(page, "Owed", "$0") === "$0", "Mark paid zeroes Owed");
    assert(await page.getByText(/^Paid \$60 · /).isVisible(), "work log shows the payment");
    assert(await stat(page, "This month") === "$60", "This month keeps paid check-ins");

    console.log("Add reminders");
    await page.getByRole("link", { name: "Add a reminder or job" }).click();
    await page.getByLabel("What needs doing?").fill("Check mail");
    await page.getByLabel("Repeat").selectOption("weekly");
    await page.getByRole("button", { name: "Mon" }).click();
    await page.getByRole("button", { name: "Thu" }).click();
    await page.getByRole("button", { name: "Add reminder" }).click();
    await page.getByRole("heading", { name: "Smith Cottage" }).waitFor();
    assert(await page.getByText("Check mail").first().isVisible(), "weekly reminder listed under Coming up");

    await page.getByRole("link", { name: "Add a reminder or job" }).click();
    await page.getByLabel("What needs doing?").fill("Water the ferns");
    await page.getByLabel("Time", { exact: true }).fill("00:05");
    await page.getByRole("button", { name: "Add reminder" }).click();
    await page.getByRole("heading", { name: "Smith Cottage" }).waitFor();
    await shot(page, "house.png");

    console.log("Home and done");
    await page.getByRole("link", { name: "Today" }).click();
    await page.locator("h1.page-title", { hasText: "Today" }).waitFor();
    await page.getByRole("button", { name: 'Mark "Water the ferns" done' }).waitFor();
    await shot(page, "home.png");
    await page.getByRole("button", { name: 'Mark "Water the ferns" done' }).click();
    await page.getByText("Done: Water the ferns").waitFor();
    await page.waitForFunction(() => !document.querySelector('[aria-label="Mark \\"Water the ferns\\" done"]'));
    assert(true, "marking done removes it from Today, with an undo toast");

    console.log("Calendar");
    await page.getByRole("link", { name: "Calendar" }).click();
    await page.locator(".cal-grid").waitFor();
    assert((await page.locator(".cal-day .dot").count()) >= 4, "weekly reminder shows dots across the month");
    await shot(page, "calendar.png");
    await page.getByRole("button", { name: "Next 14 days" }).click();
    await page.locator(".row-title", { hasText: "Check mail" }).first().waitFor();
    assert((await page.locator(".row-title", { hasText: "Check mail" }).count()) >= 4, "agenda lists upcoming Mon/Thu checks");

    console.log("Today totals");
    await page.getByRole("link", { name: "Today" }).click();
    await page.getByText("All houses").waitFor();
    assert(await waitStat(page, "Owed", "$0") === "$0" && await stat(page, "This month") === "$60", "Today shows all-houses Owed $0 and This month $60");

    console.log("Settings");
    await page.getByRole("link", { name: "Settings" }).click();
    await page.getByText("Notifications").first().waitFor();
    await page.getByLabel("Price per check-in").fill("45");
    await page.getByRole("button", { name: "Save price" }).click();
    await page.getByText("Price saved · $45").waitFor();
    await shot(page, "settings.png");
    assert(true, "price saved");

    console.log("Price and expenses on the house page");
    await page.getByRole("link", { name: "Houses", exact: true }).click();
    await page.getByRole("link", { name: /Smith Cottage/ }).click();
    await page.getByRole("button", { name: "Check in · $45" }).waitFor();
    assert(true, "check-in button shows the new price");
    await page.getByRole("button", { name: "Add expense" }).click();
    await page.getByLabel("What for?").fill("Light bulbs");
    await page.getByLabel("Amount ($)").fill("12.50");
    await page.getByRole("button", { name: "Save expense" }).click();
    await page.getByText("Expense added · $12.50").waitFor();
    assert(await waitStat(page, "Owed", "$12.50") === "$12.50", "expense adds to Owed");
    assert(await page.getByText("Expense · Light bulbs · $12.50").isVisible(), "work log shows the expense");
    await shot(page, "house.png");
    if (process.env.E2E_FULLPAGE) await page.screenshot({ path: process.env.E2E_FULLPAGE, fullPage: true });

    console.log("Reminder cron runs without errors");
    const r = await fetch(BASE + "/__scheduled?cron=*+*+*+*+*");
    assert(r.ok, "scheduled handler responds OK");

    assert(errors.length === 0, "no console errors" + (errors.length ? ": " + errors.join(" | ") : ""));
    console.log("\nE2E PASSED");
  } catch (err) {
    console.error("\nE2E FAILED:", err.message);
    console.error(serverLog.split("\n").slice(-30).join("\n"));
    process.exitCode = 1;
  } finally {
    await browser.close();
    // wrangler runs under npx; kill the whole process group so workerd stops too.
    try { process.kill(-server.pid, "SIGTERM"); } catch {}
    process.exit(process.exitCode ?? 0);
  }
}

main();
