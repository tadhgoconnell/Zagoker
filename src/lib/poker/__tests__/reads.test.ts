import { describe, expect, it } from "vitest";
import { estimateEquity } from "../bots";
import type { Card } from "../cards";
import type { ActionRecord } from "../engine";
import {
  bluffRate,
  handStrength,
  learnFromHand,
  preflopStrength,
  pressure,
  rangeFor,
  rangeWeights,
  readingSkill,
  type Tendencies,
} from "../reads";
import { seededRandomInt } from "./helpers";

const rng = (seed: number) => {
  const r = seededRandomInt(seed);
  return () => r(1_000_000) / 1_000_000;
};
const act = (seat: number, type: ActionRecord["type"], added: number, street: ActionRecord["street"] = "flop"): ActionRecord => ({
  seat,
  street,
  type,
  added,
  streetBet: added,
  allIn: false,
});

describe("hand strength", () => {
  it("ranks starting hands sensibly", () => {
    const s = (a: Card, b: Card) => preflopStrength([a, b]);
    expect(s("As", "Ah")).toBe(1);
    expect(s("As", "Ah")).toBeGreaterThan(s("Ks", "Kh"));
    expect(s("Ks", "Kh")).toBeGreaterThan(s("As", "Kd"));
    expect(s("As", "Ks")).toBeGreaterThan(s("As", "Kd"));
    expect(s("As", "Kd")).toBeGreaterThan(s("9s", "8s"));
    expect(s("9s", "8s")).toBeGreaterThan(s("7d", "2c"));
  });

  it("ranks made hands after the flop: set, top pair, lower pair, a pair on the board, nothing", () => {
    const board: Card[] = ["Kh", "8c", "8d", "3s", "2h"];
    const s = (a: Card, b: Card) => handStrength([a, b], board);
    expect(s("Kd", "Kc")).toBeGreaterThan(s("Ks", "Qd")); // full house > two pair (top pair + board pair)
    expect(handStrength(["Ks", "Qd"], ["Kh", "7c", "2d"])).toBeGreaterThan(handStrength(["7s", "6d"], ["Kh", "7c", "2d"]));
    expect(handStrength(["7s", "6d"], ["Kh", "7c", "2d"])).toBeGreaterThan(handStrength(["As", "Qd"], ["Kh", "7c", "2d"]));
    expect(handStrength(["Qs", "Jd"], ["Kh", "7c", "7d"])).toBe(0.2); // only the board's pair
    expect(handStrength(["4s", "5d"], ["Ah", "Ac", "Ad", "Kc", "Kd"])).toBe(0.08); // playing the board
  });
});

describe("reading bets", () => {
  it("tells checking, calling and betting apart, and big bets from small", () => {
    expect(pressure([act(1, "check", 0)], 1)).toEqual({ kind: "none", level: 0 });
    expect(pressure([act(0, "post_bb", 20, "preflop"), act(1, "call", 20, "preflop")], 1).kind).toBe("call");
    const small = pressure([act(0, "bet", 100), act(1, "raise", 50)], 1); // half the pot
    const big = pressure([act(0, "bet", 100), act(1, "raise", 300)], 1); // three times the pot
    expect(small.kind).toBe("raise");
    expect(big.level).toBeGreaterThan(small.level);
    expect(big.level).toBeLessThanOrEqual(1);
  });

  it("a big bet makes strong hands much likelier than weak ones; bluffers less so; weak bots barely read", () => {
    const big = { kind: "raise" as const, level: 0.9 };
    // A spread of possible hands: mostly weak, a few strong.
    const strengths = [0.12, 0.12, 0.12, 0.2, 0.4, 0.42, 0.58, 0.7, 0.8, 0.95];
    const ratio = (bluff: number, read: number) => {
      const w = rangeWeights(rangeFor(big, bluff, read)!, strengths);
      return w[9] / w[0]; // the strongest hand over the weakest
    };
    expect(ratio(0.1, 1)).toBeGreaterThan(5);
    expect(ratio(0.5, 1)).toBeLessThan(ratio(0.1, 1));
    expect(rangeFor(big, 0.1, readingSkill(2))).toBeNull(); // difficulty 2 and below: no reading
    expect(rangeFor({ kind: "none", level: 0 }, 0.1, 1)).toBeNull(); // checking says nothing
    expect(readingSkill(10)).toBe(1);
    expect(readingSkill(7)).toBeGreaterThan(0.5);
  });

  it("a hand that looks good against anything looks worse against someone who raised big", () => {
    const hole: Card[] = ["Ks", "Qd"];
    const board: Card[] = ["Kh", "7c", "2d"]; // top pair
    const raise = { kind: "raise" as const, level: 1 };
    const anything = estimateEquity(hole, board, 1, 3000, rng(1));
    const againstRaise = estimateEquity(hole, board, 1, 3000, rng(1), [rangeFor(raise, 0.1, 1)]);
    const againstBluffer = estimateEquity(hole, board, 1, 3000, rng(1), [rangeFor(raise, 0.6, 1)]);
    expect(anything).toBeGreaterThan(0.75);
    expect(againstRaise).toBeLessThan(anything - 0.2);
    expect(againstBluffer).toBeGreaterThan(againstRaise + 0.05);
  });
});

describe("remembering bluffs", () => {
  const river: Card[] = ["Kh", "7c", "2d", "9s", "4h"];
  const showdown = (t: Tendencies, holeCards: Card[], bet = true) =>
    learnFromHand(t, {
      actions: bet ? [act(1, "bet", 100, "river")] : [act(1, "check", 0, "river")],
      shown: [{ seat: 1, holeCards }],
      board: river,
      playerId: (seat) => (seat === 1 ? "niamh" : undefined),
    });

  it("starts everyone at the same guess", () => {
    expect(bluffRate({}, "niamh")).toBeCloseTo(0.15);
    expect(bluffRate({}, undefined)).toBeCloseTo(0.15);
  });

  it("learns who bets with nothing and who bets with the goods", () => {
    let bluffer: Tendencies = {};
    let honest: Tendencies = {};
    for (let i = 0; i < 6; i++) {
      bluffer = showdown(bluffer, ["Qs", "Jd"]); // nothing
      honest = showdown(honest, ["Kd", "Kc"]); // a set
    }
    expect(bluffRate(bluffer, "niamh")).toBeGreaterThan(0.45);
    expect(bluffRate(honest, "niamh")).toBeLessThan(0.1);
  });

  it("learns nothing from players who did not bet, or from unshown hands", () => {
    const quiet = showdown({}, ["Qs", "Jd"], false);
    expect(quiet).toEqual({});
    const folded = learnFromHand({}, { actions: [act(1, "bet", 100, "river")], shown: [], board: river, playerId: () => "niamh" });
    expect(folded).toEqual({});
  });
});
