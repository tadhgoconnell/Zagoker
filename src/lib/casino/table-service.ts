/**
 * Shared blackjack and roulette tables: validates what a player asks for,
 * runs the rules and moves chips, through a store (the database live, an
 * in-memory one in tests). Chips come straight from and go back to the
 * player's balance, as in the solo games: there is no buy-in.
 *
 * Timers live in the stored `deadline`. Any browser at the table may ask
 * for a "tick" once it has passed; the server checks the deadline itself
 * and the version, so only one tick moves the round on.
 */
import { z } from "zod";
import { GameError } from "@/lib/game/errors";
import type { RandomInt } from "@/lib/poker/cards";
import { newShoe } from "./blackjack";
import { betSchema, type RouletteBet } from "./roulette";
import {
  BET_WINDOW_MS,
  RESULT_MS,
  TURN_MS,
  TableRuleError,
  actAtTable,
  dealTable,
  newTableRound,
  placeTableBet,
  tableExtraStake,
  tablePayouts,
  timeoutTurn,
  toTableView,
  type TableBjState,
} from "./table-blackjack";
import {
  RouletteTableError,
  SPIN_BET_WINDOW_MS,
  SPIN_RESULT_MS,
  newRouletteRound,
  placeRouletteBets,
  spinTable,
  stakeOf,
  toRouletteView,
  type TableRouletteState,
} from "./table-roulette";

export type CasinoTableInfo = {
  id: string;
  game: "blackjack" | "roulette";
  name: string;
  min_bet: number;
  max_bet: number;
  seats: number;
};

export type LoadedCasinoTable = {
  table: CasinoTableInfo;
  /** Players seated now (stale seats already left out). */
  seats: { seat_no: number; user_id: string }[];
  version: number;
  state: TableBjState | TableRouletteState | null;
  deadline: string | null;
};

export type ChipMove = { userId: string; amount: number; kind: "casino_bet" | "casino_payout" };

export interface TableStore {
  load(tableId: string): Promise<LoadedCasinoTable | null>;
  /** Saves if `expectedVersion` is still current, moving chips in the same transaction. */
  save(
    tableId: string,
    expectedVersion: number,
    state: unknown,
    view: unknown,
    deadline: string | null,
    moves: ChipMove[],
  ): Promise<number>;
}

export const tableBetSchema = z.union([
  z.object({ amount: z.number().int() }),
  z.object({ bets: z.array(betSchema).min(1).max(60) }),
]);
export const tableActSchema = z.object({
  action: z.enum(["hit", "stand", "double", "split"]),
  version: z.number().int().nonnegative(),
});
export const tableTickSchema = z.object({ version: z.number().int().nonnegative() });

/** Allowance for clock differences before a timer counts as run out. */
const GRACE_MS = 300;
const at = (now: number, ms: number) => new Date(now + ms).toISOString();

const viewOf = (t: CasinoTableInfo, s: TableBjState | TableRouletteState) =>
  t.game === "blackjack" ? toTableView(s as TableBjState) : toRouletteView(s as TableRouletteState);

function stateOf(data: LoadedCasinoTable): TableBjState | TableRouletteState {
  if (data.state) return data.state;
  return data.table.game === "blackjack" ? newTableRound(1) : newRouletteRound(1);
}

async function mustLoad(store: TableStore, tableId: string): Promise<LoadedCasinoTable> {
  const data = await store.load(tableId);
  if (!data) throw new GameError("table_not_found", 404, "There is no such table.");
  return data;
}

/** Rule errors from the engines become answers the player understands. */
function rules<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof TableRuleError || e instanceof RouletteTableError) throw new GameError("not_allowed", 409, e.message);
    throw e;
  }
}

const credits = (payouts: Record<string, number>): ChipMove[] =>
  Object.entries(payouts)
    .filter(([, amount]) => amount > 0)
    .map(([userId, amount]) => ({ userId, amount, kind: "casino_payout" }));

function limitsMessage(t: CasinoTableInfo) {
  return `Bets at this table are ${t.min_bet.toLocaleString("en-US")} to ${t.max_bet.toLocaleString("en-US")} chips.`;
}

/**
 * A seated player bets: a blackjack stake, or roulette chips on the board.
 * Players often bet at the same moment; a bet that loses that race is simply
 * placed again on the new state.
 */
export async function tableBet(
  store: TableStore,
  tableId: string,
  userId: string,
  input: z.infer<typeof tableBetSchema>,
  now = Date.now(),
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await placeBet(store, tableId, userId, input, now);
    } catch (e) {
      if (!(e instanceof GameError && e.code === "stale") || attempt === 3) throw e;
    }
  }
}

async function placeBet(
  store: TableStore,
  tableId: string,
  userId: string,
  input: z.infer<typeof tableBetSchema>,
  now: number,
): Promise<void> {
  const data = await mustLoad(store, tableId);
  const seat = data.seats.find((s) => s.user_id === userId);
  if (!seat) throw new GameError("not_seated", 409, "Sit down at the table first.");
  const t = data.table;
  const state = stateOf(data);
  // The countdown starts with the first bet of the round.
  const deadline = data.deadline ?? at(now, t.game === "blackjack" ? BET_WINDOW_MS : SPIN_BET_WINDOW_MS);

  if (t.game === "blackjack") {
    if (!("amount" in input)) throw new GameError("invalid_request", 400, "Choose a bet.");
    if (input.amount < t.min_bet || input.amount > t.max_bet) throw new GameError("invalid_bet", 400, limitsMessage(t));
    const next = rules(() => placeTableBet(state as TableBjState, seat.seat_no, userId, input.amount));
    await store.save(tableId, data.version, next, viewOf(t, next), deadline, [{ userId, amount: -input.amount, kind: "casino_bet" }]);
    return;
  }

  if (!("bets" in input)) throw new GameError("invalid_request", 400, "Put chips on the board.");
  const bets = input.bets as RouletteBet[];
  const before = stakeOf((state as TableRouletteState).bets[userId]);
  const adding = stakeOf(bets);
  if (before + adding < t.min_bet) throw new GameError("invalid_bet", 400, limitsMessage(t));
  const next = rules(() => placeRouletteBets(state as TableRouletteState, userId, bets, t.max_bet));
  await store.save(tableId, data.version, next, viewOf(t, next), deadline, [{ userId, amount: -adding, kind: "casino_bet" }]);
}

/** The player on turn at a blackjack table makes a move. */
export async function tableAct(
  store: TableStore,
  tableId: string,
  userId: string,
  input: z.infer<typeof tableActSchema>,
  now = Date.now(),
): Promise<void> {
  const data = await mustLoad(store, tableId);
  if (data.table.game !== "blackjack") throw new GameError("not_allowed", 409, "That is a blackjack move.");
  if (data.version !== input.version) throw new GameError("stale", 409, "The game has moved on. Refreshing.");
  const state = stateOf(data) as TableBjState;
  const seat = data.seats.find((s) => s.user_id === userId);
  if (!seat || !state.turn || state.turn.seat !== seat.seat_no) throw new GameError("not_your_turn", 409, "It is not your turn.");
  const extra = tableExtraStake(state, input.action);
  const next = rules(() => actAtTable(state, seat.seat_no, input.action));
  const moves: ChipMove[] = extra > 0 ? [{ userId, amount: -extra, kind: "casino_bet" }] : [];
  const over = next.phase === "result";
  if (over) moves.push(...credits(tablePayouts(next)));
  await store.save(tableId, data.version, next, viewOf(data.table, next), at(now, over ? RESULT_MS : TURN_MS), moves);
}

/**
 * Moves the round on when its timer has run out: deal or spin when betting
 * closes, stand a hand whose time is up, start the next round after the
 * results. Asked for by any browser at the table.
 */
export async function tableTick(
  store: TableStore,
  tableId: string,
  version: number,
  randomInt: RandomInt,
  now = Date.now(),
): Promise<void> {
  const data = await mustLoad(store, tableId);
  if (data.version !== version) throw new GameError("stale", 409, "The game has moved on. Refreshing.");
  const t = data.table;
  const state = stateOf(data);
  // A player who has left the table is not waited for: their hand stands at once.
  const bj = t.game === "blackjack" ? (state as TableBjState) : null;
  const turnLeft =
    bj?.turn != null && !data.seats.some((s) => s.seat_no === bj.turn!.seat && s.user_id === bj.seats[bj.turn!.seat]?.userId);
  if (!turnLeft && (!data.deadline || now + GRACE_MS < new Date(data.deadline).getTime())) {
    throw new GameError("not_yet", 409, "Not yet.");
  }
  let next: TableBjState | TableRouletteState;
  let deadline: string | null;
  let moves: ChipMove[] = [];

  if (t.game === "blackjack") {
    const s = state as TableBjState;
    if (s.phase === "result") {
      next = newTableRound(s.round + 1);
      deadline = null; // waits for the first bet
    } else {
      next = s.phase === "betting" ? dealTable(s, newShoe(randomInt)) : timeoutTurn(s);
      const over = next.phase === "result";
      if (over) moves = credits(tablePayouts(next));
      deadline = at(now, over ? RESULT_MS : TURN_MS);
    }
  } else {
    const s = state as TableRouletteState;
    if (s.phase === "result") {
      next = newRouletteRound(s.round + 1);
      deadline = null;
    } else {
      next = spinTable(s, randomInt(37));
      moves = credits(Object.fromEntries(Object.entries((next as TableRouletteState).results).map(([u, r]) => [u, r.payout])));
      deadline = at(now, SPIN_RESULT_MS);
    }
  }
  await store.save(tableId, data.version, next, viewOf(t, next), deadline, moves);
}

/** The table as everyone may see it, for a fresh screen. */
export function tableView(data: LoadedCasinoTable) {
  return viewOf(data.table, stateOf(data));
}
