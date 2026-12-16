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

    console.log("Clock in and out");
    await page.getByRole("button", { name: "Clock in" }).click();
    await page.getByRole("button", { name: /Clock out/ }).waitFor();
    assert(true, "clock-in switches the button to clock-out");
    await page.getByRole("button", { name: /Clock out/ }).click();
    await page.getByLabel("What did you do?").fill("Watered plants, brought in mail");
    await page.getByRole("button", { name: "Clock out", exact: true }).click();
    await page.locator(".note", { hasText: "Watered plants, brought in mail" }).waitFor();
    assert(await page.getByRole("button", { name: "Clock in" }).isVisible(), "clocked out, work note in the log");

    console.log("Add a past visit");
    await page.getByRole("link", { name: "Add past visit" }).click();
    await page.getByLabel("Start", { exact: true }).fill("10:00");
    await page.getByLabel("End", { exact: true }).fill("09:00");
    await page.getByRole("button", { name: "Save" }).click();
    await page.getByText("End time must be after start time").waitFor();
    assert(true, "end-before-start shows a clear error");
    await page.getByLabel("End", { exact: true }).fill("11:30");
    await page.getByLabel("What did you do?").fill("Fixed gutter");
    await page.getByRole("button", { name: "Save" }).click();
    await page.locator(".note", { hasText: "Fixed gutter" }).waitFor();
    assert(await page.getByText("1 h 30 m").first().isVisible(), "past visit logged with its duration");

    console.log("Overnight visit can be added and edited");
    await page.getByRole("link", { name: "Add past visit" }).click();
    await page.getByLabel("Date", { exact: true }).fill("2026-12-10");
    await page.getByLabel("Start", { exact: true }).fill("22:00");
    await page.getByLabel("End date").fill("2026-12-11");
    await page.getByLabel("End", { exact: true }).fill("01:00");
    await page.getByLabel("What did you do?").fill("Overnight check");
    await page.getByRole("button", { name: "Save" }).click();
    await page.locator(".note", { hasText: "Overnight check" }).waitFor();
    await page.locator("a.row", { hasText: "Overnight check" }).click();
    await page.getByLabel("What did you do?").fill("Overnight check, all quiet");
    await page.getByRole("button", { name: "Save" }).click();
    await page.locator(".note", { hasText: "Overnight check, all quiet" }).waitFor();
    assert(await page.locator("a.row", { hasText: "all quiet" }).getByText("3 h", { exact: true }).isVisible(), "overnight visit (3 h) saves and re-saves after editing");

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

    console.log("Settings");
    await page.getByRole("link", { name: "Settings" }).click();
    await page.getByText("Notifications").first().waitFor();
    await shot(page, "settings.png");
    assert(true, "settings page renders");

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
