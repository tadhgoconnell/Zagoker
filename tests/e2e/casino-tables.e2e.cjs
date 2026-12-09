/**
 * Shared blackjack and roulette tables and parties, with the real game server
 * and database, in two browsers: two guests sit at the same blackjack table
 * and play a round, form a party, the leader moves to roulette and the other
 * follows from the pop-up, then they spin together. Balances must match what
 * the tables reported. Creates two throwaway zagtest_* guests.
 *
 *   BASE_URL=http://localhost:3000 node tests/e2e/casino-tables.e2e.cjs
 *   (BROWSER_PROXY=http://host:port for a proxied network)
 */
const { chromium, devices } = require("playwright");

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const SHOTS = process.env.SCREENSHOT_DIR;
const BJ = process.env.BJ_TABLE ?? "blackjack-2";
const RL = process.env.RL_TABLE ?? "roulette-1";
const proxied = !!process.env.BROWSER_PROXY;
let failed = 0;
const check = (ok, label, extra = "") => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} - ${label}${extra !== "" ? ` (${extra})` : ""}`);
};
const chips = (text) => Number(String(text).replace(/[^0-9]/g, ""));

async function guest(browser, device, suffix) {
  const ctx = await browser.newContext({ ...devices[device], ignoreHTTPSErrors: proxied });
  const page = await ctx.newPage();
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(e.message));
  const name = `zagtest_${Date.now().toString(36).slice(-5)}${suffix}`;
  await page.goto(`${BASE}/play`);
  await page.fill("[name=username]", name);
  await page.click("main button[type=submit]");
  await page.waitForURL("**/lobby", { timeout: 30000 });
  page.username = name;
  return page;
}

const shot = (page, name) => (SHOTS ? page.screenshot({ path: `${SHOTS}/${name}.png` }) : null);
/** The table on screen. Next.js keeps pages visited before hidden in the page, so always scope to it. */
const T = (page, id) => page.locator(`[data-casino-table="${id}"]:visible`);
const balanceOf = async (page, id) => chips(await T(page, id).locator("[data-balance]").innerText());

/** Plays this player's turns (stand on 15+) until the round's result shows. Short waits only:
 *  the result is on screen for 7 seconds. */
async function playRound(page) {
  const t = T(page, BJ);
  const quick = { timeout: 1500 };
  for (let k = 0; k < 150; k++) {
    if (await t.locator("[data-result]").isVisible().catch(() => false)) return true;
    const stand = t.getByRole("button", { name: /^Stand/ });
    if (await stand.isEnabled().catch(() => false)) {
      const text = await t.locator(`[data-seat]:has-text("(you)") [data-hand] .font-mono`).first().innerText(quick).catch(() => "21");
      const total = parseInt(text.split("/").pop());
      const hit = t.getByRole("button", { name: /^Hit/ });
      if (total < 15 && (await hit.isEnabled().catch(() => false))) await hit.click(quick).catch(() => {});
      else await stand.click(quick).catch(() => {});
    }
    await page.waitForTimeout(400);
  }
  return false;
}

(async () => {
  const browser = await chromium.launch(proxied ? { proxy: { server: process.env.BROWSER_PROXY, bypass: "localhost,127.0.0.1" } } : {});
  const a = await guest(browser, "iPad (gen 7) landscape", "a");
  const b = await guest(browser, "iPhone 13", "b");

  // --- The table list, and sitting down. ---
  await a.goto(`${BASE}/blackjack`);
  check(await a.locator(`[data-table-link="${BJ}"]`).waitFor({ timeout: 15000 }).then(() => true, () => false), "the blackjack page lists the shared tables");
  await a.locator(`[data-table-link="${BJ}"]`).click();
  await a.waitForURL(`**/casino/${BJ}**`, { timeout: 20000 });
  await b.goto(`${BASE}/casino/${BJ}?sit=1`);
  for (const p of [a, b]) await T(p, BJ).getByText("(you)").first().waitFor({ timeout: 20000 });
  await T(a, BJ).getByText(b.username).first().waitFor({ timeout: 15000 });
  check(true, "both guests are seated and see each other");

  // --- A blackjack round together. ---
  const ta = T(a, BJ);
  const tb = T(b, BJ);
  const startA = await balanceOf(a, BJ);
  const startB = await balanceOf(b, BJ);
  check(startA === 10000 && startB === 10000, "both start with 10,000", `${startA} ${startB}`);
  await ta.getByRole("button", { name: "Add 10 chip" }).click();
  await ta.getByRole("button", { name: "Place bet" }).click();
  await ta.getByText(/Bets close in/).waitFor({ timeout: 10000 });
  await tb.getByText(/Bets close in/).waitFor({ timeout: 10000 });
  check(true, "the first bet starts the betting countdown for everyone");
  await tb.getByRole("button", { name: "Add 25 chip" }).click();
  await tb.getByRole("button", { name: "Place bet" }).click();
  await tb.locator(`[data-bet="25"]`).waitFor({ timeout: 10000 });
  await ta.locator(`[data-bet="25"]`).waitFor({ timeout: 10000 });
  check(true, "each player sees the other's bet");
  const [doneA, doneB] = await Promise.all([playRound(a), playRound(b)]);
  check(doneA && doneB, "the round is dealt, played in turn and settled on both screens");
  await shot(a, "tables-bj-result-ipad");
  await shot(b, "tables-bj-result-phone");
  await a.waitForTimeout(1500);
  const netA = Number(await ta.locator("[data-result]").getAttribute("data-result"));
  const netB = Number(await tb.locator("[data-result]").getAttribute("data-result"));
  const afterA = await balanceOf(a, BJ);
  const afterB = await balanceOf(b, BJ);
  check(afterA === startA + netA, "player A's balance moved by exactly the result", `${startA} ${netA >= 0 ? "+" : ""}${netA} = ${afterA}`);
  check(afterB === startB + netB, "player B's balance moved by exactly the result", `${startB} ${netB >= 0 ? "+" : ""}${netB} = ${afterB}`);

  // --- A party: A invites B, B accepts. ---
  await ta.locator("[data-invite]").first().click();
  await ta.getByText(/Party invite sent/).waitFor({ timeout: 10000 });
  await b.locator("[data-party-invite]").waitFor({ timeout: 20000 });
  check(await b.locator("[data-party-invite]").innerText().then((t) => t.includes(a.username)), "B gets a pop-up naming who invited them");
  await shot(b, "tables-party-invite-phone");
  await b.getByRole("button", { name: "Join party" }).click();
  await b.locator("[data-party-button]").waitFor({ timeout: 15000 });
  await a.locator("[data-party-button]").waitFor({ timeout: 20000 });
  check((await a.locator("[data-party-button]").innerText()).includes("2"), "both see a party of 2");

  // --- The leader moves to roulette; B follows from the pop-up. ---
  await a.goto(`${BASE}/casino/${RL}?sit=1`);
  await T(a, RL).getByText("(you)").first().waitFor({ timeout: 20000 });
  await b.locator("[data-party-follow]").waitFor({ timeout: 40000 });
  check((await b.locator("[data-party-follow]").innerText()).includes("Roulette"), "B is offered to follow the leader to roulette");
  await shot(b, "tables-party-follow-phone");
  await b.getByRole("button", { name: "Follow" }).click();
  await b.waitForURL(`**/casino/${RL}**`, { timeout: 20000 });
  await T(b, RL).getByText("(you)").first().waitFor({ timeout: 20000 });
  await T(b, RL).getByText(a.username).first().waitFor({ timeout: 15000 });
  check(true, "following takes B to the leader's roulette table and seats them");

  // --- A spin together. ---
  const ra = T(a, RL);
  const rb = T(b, RL);
  const rStartA = await balanceOf(a, RL);
  const rStartB = await balanceOf(b, RL);
  for (const [t, spot] of [[ra, "red"], [rb, "black"]]) {
    await t.locator(`[data-spot="${spot}"]`).click();
    await t.locator(`[data-spot="${spot}"]`).click();
    await t.locator("[data-place]").click();
    await t.page().waitForTimeout(800);
  }
  await ra.getByText(/Bets close in/).waitFor({ timeout: 10000 });
  await ra.locator("[data-players]").getByText("20 on").nth(1).waitFor({ timeout: 10000 }).catch(() => {});
  check((await ra.locator("[data-players]").innerText()).split("20 on").length === 3, "each player's chips on the table are shown to everyone");
  await shot(a, "tables-roulette-betting-ipad");
  await ra.locator("[data-result]").waitFor({ timeout: 45000 });
  await rb.locator("[data-result]").waitFor({ timeout: 15000 });
  const number = Number(await ra.locator("[data-result]").getAttribute("data-result"));
  check(number === Number(await rb.locator("[data-result]").getAttribute("data-result")), "one spin: both see the same number", number);
  await a.waitForTimeout(1500);
  const rNetA = Number((await ra.locator("[data-net]").getAttribute("data-net")) ?? "-20");
  const rNetB = Number((await rb.locator("[data-net]").getAttribute("data-net")) ?? "-20");
  check(rNetA + rNetB === (number === 0 ? -40 : 0), "red and black: one wins 20, the other loses 20 (both lose on 0)", `${rNetA} ${rNetB}`);
  check((await balanceOf(a, RL)) === rStartA + rNetA, "A's balance after the spin", `${rStartA} -> ${await balanceOf(a, RL)}`);
  check((await balanceOf(b, RL)) === rStartB + rNetB, "B's balance after the spin", `${rStartB} -> ${await balanceOf(b, RL)}`);
  await shot(a, "tables-roulette-result-ipad");

  // --- Leaving the party ends a party of two. ---
  await b.locator("[data-party-button]").click();
  await b.getByRole("button", { name: "Leave party" }).click();
  await b.locator("[data-party-button]").waitFor({ state: "detached", timeout: 15000 });
  await a.locator("[data-party-button]").waitFor({ state: "detached", timeout: 40000 });
  check(true, "leaving ends a party of two for both");

  for (const p of [a, b]) {
    await T(p, RL).getByRole("button", { name: /^Leave$/ }).click();
    await p.waitForURL("**/roulette", { timeout: 20000 });
  }
  check(true, "both leave the table");
  check(a.errors.length + b.errors.length === 0, "no page errors", [...a.errors, ...b.errors].join(" | "));
  await browser.close();
  console.log(failed ? `\n${failed} check(s) failed` : "\nAll checks passed");
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
