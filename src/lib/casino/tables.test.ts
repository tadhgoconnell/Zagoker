import { describe, expect, it } from "vitest";
import { seededRandomInt } from "@/lib/poker/__tests__/helpers";
import type { Card } from "@/lib/poker/cards";
import { handTotal } from "./blackjack";
import { actAtTable, dealTable, newTableRound, placeTableBet, tableActions, tablePayouts, timeoutTurn, toTableView, type TableBjState } from "./table-blackjack";
import { MemoryTableStore } from "./table-memory-store";
import { newRouletteRound, placeRouletteBets, spinTable } from "./table-roulette";
import { tableAct, tableBet, tableTick } from "./table-service";

/** A shoe that deals these cards in this order. */
const rigged = (...cards: string[]) => [...(cards as Card[])].reverse();

describe("blackjack table rules", () => {
  const twoPlayers = () => placeTableBet(placeTableBet(newTableRound(1), 0, "ann", 100), 2, "bob", 50);

  it("deals everyone who bet, then each plays in seat order, then the dealer once", () => {
    // ann: T 7 (17); bob: 9 2 (11); dealer: T 6 (16) draws a 5 -> 21? no: we give the dealer a T -> bust
    let s = dealTable(twoPlayers(), rigged("Ts", "9h", "Kd", "7c", "2s", "6d", "Th"));
    expect(s.phase).toBe("playing");
    expect(s.turn).toEqual({ seat: 0, hand: 0 });
    expect(() => actAtTable(s, 2, "hit")).toThrow(/not your turn/);
    s = actAtTable(s, 0, "stand");
    expect(s.turn).toEqual({ seat: 2, hand: 0 });
    expect(tableActions(s)).toContain("double");
    s = actAtTable(s, 2, "stand");
    expect(s.phase).toBe("result");
    expect(handTotal(s.dealer).total).toBe(26); // 16 then a ten: bust
    expect(tablePayouts(s)).toEqual({ ann: 200, bob: 100 });
  });

  it("time running out stands the hand and moves on", () => {
    let s = dealTable(twoPlayers(), rigged("Ts", "9h", "Kd", "7c", "2s", "6d", "Th"));
    s = timeoutTurn(s);
    expect(s.turn?.seat).toBe(2);
  });

  it("hides the shoe and the hole card from everyone until the results", () => {
    const s = dealTable(twoPlayers(), rigged("Ts", "9h", "Kd", "7c", "2s", "6d", "Th"));
    const view = toTableView(s);
    expect(view.dealer).toEqual(["Kd", null]);
    expect(JSON.stringify(view)).not.toContain("6d");
    expect(view).not.toHaveProperty("shoe");
  });

  it("a dealer blackjack ends the round at once", () => {
    const s = dealTable(twoPlayers(), rigged("Ts", "9h", "As", "7c", "2s", "Kd"));
    expect(s.phase).toBe("result");
    expect(tablePayouts(s)).toEqual({ ann: 0, bob: 0 });
  });

  it("refuses a second bet and bets after the deal", () => {
    expect(() => placeTableBet(twoPlayers(), 0, "ann", 10)).toThrow(/already/);
    const dealt = dealTable(twoPlayers(), rigged("Ts", "9h", "Kd", "7c", "2s", "6d", "Th"));
    expect(() => placeTableBet(dealt, 1, "cat", 10)).toThrow(/closed/);
  });

  it("over many random rounds every hand is settled and pays at most 2.5x its stake", () => {
    const r = seededRandomInt(4);
    for (let i = 0; i < 400; i++) {
      let s: TableBjState = newTableRound(i);
      for (let seat = 0; seat < 4; seat++) if (r(3) > 0) s = placeTableBet(s, seat, `p${seat}`, 10 + r(100));
      if (Object.keys(s.seats).length === 0) continue;
      const shoe: Card[] = [];
      for (let d = 0; d < 6; d++) for (const c of ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"]) for (const x of "shdc") shoe.push(`${c}${x}` as Card);
      for (let k = shoe.length - 1; k > 0; k--) { const j = r(k + 1); [shoe[k], shoe[j]] = [shoe[j], shoe[k]]; }
      s = dealTable(s, shoe);
      while (s.phase === "playing") {
        const a = tableActions(s);
        s = r(5) === 0 ? timeoutTurn(s) : actAtTable(s, s.turn!.seat, a[r(a.length)]);
      }
      for (const p of Object.values(s.seats)) for (const h of p.hands) {
        expect(h.outcome).toBeDefined();
        expect(h.payout!).toBeLessThanOrEqual(h.bet * 2.5);
      }
    }
  });
});

describe("roulette table rules", () => {
  it("settles every player's bets on one spin", () => {
    let s = newRouletteRound(1);
    s = placeRouletteBets(s, "ann", [{ type: "red", amount: 100 }], 1000);
    s = placeRouletteBets(s, "bob", [{ type: "number", n: 7, amount: 10 }, { type: "black", amount: 20 }], 1000);
    s = placeRouletteBets(s, "ann", [{ type: "red", amount: 50 }], 1000); // adds up
    const done = spinTable(s, 7); // 7 is red
    expect(done.results).toEqual({ ann: { staked: 150, payout: 300 }, bob: { staked: 30, payout: 360 } });
    expect(() => placeRouletteBets(done, "ann", [{ type: "red", amount: 10 }], 1000)).toThrow(/closed/);
    expect(() => placeRouletteBets(s, "ann", [{ type: "red", amount: 900 }], 1000)).toThrow(/At most 1,000/);
  });
});

describe("table service (shared balance, timers)", () => {
  const setup = (game: "blackjack" | "roulette") => {
    const store = new MemoryTableStore();
    store.addTable({ id: "t", game, name: "Table", min_bet: 10, max_bet: 500, seats: 4 });
    for (const [i, u] of ["ann", "bob"].entries()) {
      store.sit("t", i, u);
      store.balances.set(u, 1000);
    }
    return store;
  };
  const version = async (s: MemoryTableStore) => (await s.load("t"))!.version;

  it("blackjack: bets start the countdown, the tick deals, moves and timeouts play out, chips add up", async () => {
    const store = setup("blackjack");
    const t0 = 1_000_000;
    await expect(tableBet(store, "t", "cat", { amount: 100 }, t0)).rejects.toThrow(/Sit down/);
    await expect(tableBet(store, "t", "ann", { amount: 5 }, t0)).rejects.toThrow(/10 to 500/);
    await tableBet(store, "t", "ann", { amount: 100 }, t0);
    await tableBet(store, "t", "bob", { amount: 50 }, t0 + 1000);
    expect(store.balances.get("ann")).toBe(900);
    const deadline = Date.parse((await store.load("t"))!.deadline!);
    expect(deadline).toBe(t0 + 15_000); // set by the first bet, not moved by the second
    await expect(tableTick(store, "t", await version(store), seededRandomInt(1), t0 + 5000)).rejects.toThrow(/Not yet/);

    let now = deadline;
    await tableTick(store, "t", await version(store), seededRandomInt(9), now);
    for (let guard = 0; guard < 20; guard++) {
      const data = (await store.load("t"))!;
      const s = data.state as TableBjState;
      if (s.phase !== "playing") break;
      const who = s.seats[s.turn!.seat].userId;
      if (guard % 2 === 0) await tableAct(store, "t", who, { action: "stand", version: data.version }, now);
      else {
        now += 20_000;
        await tableTick(store, "t", data.version, seededRandomInt(1), now); // timed out: stands
      }
    }
    const done = (await store.load("t"))!;
    expect((done.state as TableBjState).phase).toBe("result");
    const paid = tablePayouts(done.state as TableBjState);
    expect(store.balances.get("ann")).toBe(900 + (paid.ann ?? 0));
    expect(store.balances.get("bob")).toBe(950 + (paid.bob ?? 0));
    // After the results, the next round waits for a first bet.
    await tableTick(store, "t", done.version, seededRandomInt(1), now + 7_000);
    const next = (await store.load("t"))!;
    expect((next.state as TableBjState).round).toBe(2);
    expect(next.deadline).toBeNull();
  });

  it("roulette: two players, one spin, the right winnings to each", async () => {
    const store = setup("roulette");
    await tableBet(store, "t", "ann", { bets: [{ type: "red", amount: 100 }] }, 0);
    await tableBet(store, "t", "bob", { bets: [{ type: "black", amount: 100 }] }, 1000);
    await expect(tableBet(store, "t", "bob", { bets: [{ type: "red", amount: 450 }] }, 2000)).rejects.toThrow(/At most 500/);
    await tableTick(store, "t", await version(store), () => 1, 20_000); // 1 is red
    expect(store.balances.get("ann")).toBe(1100);
    expect(store.balances.get("bob")).toBe(900);
    const sum = store.ledger.reduce((a, m) => a + m.amount, 0);
    expect(sum).toBe(0); // the house won 100 from bob and paid 100 to ann
  });

  it("a stale or early tick changes nothing", async () => {
    const store = setup("roulette");
    await tableBet(store, "t", "ann", { bets: [{ type: "red", amount: 100 }] }, 0);
    await expect(tableTick(store, "t", 0, () => 1, 30_000)).rejects.toThrow(/moved on/);
    await expect(tableTick(store, "t", 1, () => 1, 10_000)).rejects.toThrow(/Not yet/);
  });
});
