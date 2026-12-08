/**
 * Roulette at a shared table: everyone bets during a 20-second window (it
 * starts with the first bet), then one spin settles every bet. Pure functions.
 */
import { combineBets, settleSpin, type RouletteBet, type SpinResult } from "./roulette";

export const SPIN_BET_WINDOW_MS = 20_000;
/** The wheel turns for 4.5 s, then the result shows for a while. */
export const SPIN_RESULT_MS = 9_000;

export type TableRouletteState = {
  round: number;
  phase: "betting" | "result";
  /** Each player's bets this round, by user id. */
  bets: Record<string, RouletteBet[]>;
  number: number | null;
  /** Stake and winnings per player, once spun. */
  results: Record<string, { staked: number; payout: number }>;
};

export class RouletteTableError extends Error {}

export function newRouletteRound(round: number): TableRouletteState {
  return { round, phase: "betting", bets: {}, number: null, results: {} };
}

export const stakeOf = (bets: readonly RouletteBet[] | undefined) => (bets ?? []).reduce((a, b) => a + b.amount, 0);

/** Adds a player's bets for this spin (more can be added until bets close). */
export function placeRouletteBets(prev: TableRouletteState, userId: string, bets: readonly RouletteBet[], maxPerSpin: number): TableRouletteState {
  if (prev.phase !== "betting") throw new RouletteTableError("Bets are closed for this spin.");
  const combined = combineBets([...(prev.bets[userId] ?? []), ...bets]);
  if (stakeOf(combined) > maxPerSpin) {
    throw new RouletteTableError(`At most ${maxPerSpin.toLocaleString("en-US")} chips a spin at this table.`);
  }
  return { ...prev, bets: { ...prev.bets, [userId]: combined } };
}

/** The wheel lands on `n`: every player's bets are settled. */
export function spinTable(prev: TableRouletteState, n: number): TableRouletteState {
  const results: TableRouletteState["results"] = {};
  for (const [userId, bets] of Object.entries(prev.bets)) {
    const r: SpinResult = settleSpin(bets, n);
    results[userId] = { staked: r.staked, payout: r.payout };
  }
  return { ...prev, phase: "result", number: n, results };
}

export type TableRouletteView = TableRouletteState & { game: "roulette" };

/** Nothing is secret at a roulette table until the spin, which happens on the server. */
export const toRouletteView = (s: TableRouletteState): TableRouletteView => ({ ...s, game: "roulette" });
