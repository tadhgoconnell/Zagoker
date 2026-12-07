/**
 * Bots at a live table, end to end against the real server and database:
 * a guest creates a table, adds two bots, plays a few hands, and deletes the
 * table. Also times each move (tap to the table updating), which shows how
 * far the server is from the database. Creates one throwaway zagtest_ guest.
 *
 *   BASE_URL=https://zagoker.vercel.app node tests/e2e/bots.e2e.cjs
 */
const { chromium, devices } = require("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const proxied = !!process.env.BROWSER_PROXY;
let failed = 0;
const check = (ok, label, extra = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${label}${extra !== "" ? ` (${extra})` : ""}`);
};
const median = (xs) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : NaN);

(async () => {
  const browser = await chromium.launch(proxied ? { proxy: { server: process.env.BROWSER_PROXY, bypass: "localhost,127.0.0.1" } } : {});
  const ctx = await browser.newContext({ ...devices["iPad (gen 7) landscape"], ignoreHTTPSErrors: proxied });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) errors.push(`CSP: ${m.text()}`); });

  const name = `zagtest_${Date.now().toString(36).slice(-6)}b`;
  await page.goto(`${BASE}/play`);
  await page.fill("[name=username]", name);
  await page.click("main button[type=submit]");
  await page.waitForURL("**/lobby", { timeout: 30000 });

  await page.getByRole("button", { name: "Create table" }).click();
  await page.fill("[name=name]", `Bots ${name.slice(-6)}`);
  await page.locator("select").nth(0).selectOption("4");
  await page.locator("select").nth(1).selectOption("3"); // 50/100
  await page.locator("select").nth(2).selectOption("20"); // 2,000 chips
  await page.getByRole("button", { name: /Create and sit down/ }).click();
  await page.waitForURL("**/table/*", { timeout: 30000 });
  await page.locator("[data-seat]:visible", { hasText: name }).waitFor();

  // --- The host adds two bots at difficulty 7. ---
  await page.getByRole("button", { name: "Add bots" }).click();
  await page.getByRole("button", { name: "2", exact: true }).click();
  await page.getByRole("button", { name: "Difficulty 7" }).click();
  await page.locator("[data-add-bots-confirm]").click();
  await page.locator("[data-bot-remove]").nth(1).waitFor({ timeout: 15000 });
  const botNames = await page.locator("[data-seat]:visible", { has: page.locator("[data-bot-remove]") }).allInnerTexts();
  check(botNames.length === 2 && botNames.every((t) => /Prefect #\d/.test(t) && /Bot 7/i.test(t)), "two bots sit down, named Prefect, marked Bot 7", botNames.map((t) => t.split("\n")[0]).join(", "));
  const header = async () => Number((await page.getByTitle("Your virtual chips").first().innerText()).replace(/[^0-9]/g, ""));
  check((await header()) === 8000, "only the host's own buy-in left their balance (bots come from the house)", await header());

  // --- Play: the host checks or calls; the bots must act by themselves. ---
  await page.getByRole("button", { name: "Start game" }).click();
  const version = () => page.locator("[data-table]").getAttribute("data-hand-version").then(Number);
  const handNo = () => page.locator("[data-table]").getAttribute("data-hand-number").then(Number);
  const myMoves = [];
  let botMoves = 0;
  let lastVersion = -1;
  let lastChange = Date.now();
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline && (await handNo()) < 4) {
    const v = await version();
    if (v !== lastVersion) {
      lastVersion = v;
      lastChange = Date.now();
    }
    const act = page.getByRole("button", { name: /^(Check|Call)/ }).first();
    if (await act.isEnabled({ timeout: 100 }).catch(() => false)) {
      const before = await version();
      const t0 = Date.now();
      await act.click();
      // Tap to table updated: the round trip to the server and back.
      const moved = await page.waitForFunction((b) => Number(document.querySelector("[data-table]")?.getAttribute("data-hand-version")) !== b, before, { timeout: 10000 }).then(() => true, () => false);
      if (moved) myMoves.push(Date.now() - t0);
      continue;
    }
    // Not our turn: count version changes made by the bots.
    const changed = await page.waitForFunction((b) => Number(document.querySelector("[data-table]")?.getAttribute("data-hand-version")) !== b, lastVersion, { timeout: 6000 }).then(() => true, () => false);
    if (changed && !(await act.isEnabled({ timeout: 100 }).catch(() => false))) botMoves++;
    if (Date.now() - lastChange > 40_000) break; // stalled
  }
  const hands = await handNo();
  // A hand can end with someone out of chips (they then leave the table, so
  // the next hand never comes): that is a finished game, not a stall.
  const seated = await page.locator("[data-seat]:visible", { hasText: /\d/ }).count();
  const someoneBust = (await page.locator("[data-bot-remove]").count()) < 2 || !(await page.locator("[data-seat]:visible", { hasText: name }).isVisible());
  check(hands >= 2 || someoneBust, "hands are dealt and finish, until someone runs out of chips", `${hands} hands, ${seated} seats left${someoneBust ? ", someone went bust" : ""}`);
  check(botMoves >= 3, "bots take their turns by themselves", `${botMoves} bot moves seen`);
  check(myMoves.length >= 2, "the host's moves go through", `${myMoves.length} moves`);
  console.log(`  Move round trip (tap to table updated): median ${median(myMoves)} ms, all: ${myMoves.join(", ")} ms`);

  // --- Clean up: delete the table. ---
  await page.locator("button[aria-label='Delete table']:visible").click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete table" }).click();
  await page.waitForURL("**/lobby", { timeout: 30000 });
  check(true, "host deletes the table");

  check(errors.length === 0, "no browser errors or blocked resources", errors.slice(0, 3).join(" | "));
  console.log(`  Guest used: ${name}`);
  await browser.close();
  console.log(failed ? `\n${failed} CHECK(S) FAILED` : "\nALL CHECKS PASSED");
  process.exit(failed ? 1 : 0);
})();
