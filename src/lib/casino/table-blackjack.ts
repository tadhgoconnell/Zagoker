/**
 * Blackjack at a shared table: up to four players against one dealer.
 * Pure functions; the server runs them and stores the state, browsers see
 * only `toTableView()` (no shoe, and the hole card hidden until the end).
 *
 * A round: betting (the countdown starts with the first bet), the deal,
 * each player's hands in seat order (a timer per move; time out = stand),
 * the dealer once against everyone, then the results. Same rules as solo:
 * 6 decks fresh each round, dealer stands on 17 and peeks for blackjack,
 * 3 to 2 rounded down, double on any two, split to 4 hands, split aces one
 * card each.
 */
import type { Card } from "@/lib/poker/cards";
import { MAX_HANDS, handTotal, isBlackjack, type BjAction, type HandOutcome } from "./blackjack";

export const TABLE_SEATS = 4;
export const BET_WINDOW_MS = 15_000;
export const TURN_MS = 20_000;
export const RESULT_MS = 7_000;

export type TableHand = {
  cards: Card[];
  bet: number;
  doubled: boolean;
  done: boolean;
  split: boolean;
  outcome?: HandOutcome;
  payout?: number;
};

export type TableSeat = { userId: string; bet: number; hands: TableHand[] };

export type TableBjState = {
  round: number;
  phase: "betting" | "playing" | "result";
  shoe: Card[];
  dealer: Card[];
  /** By seat number. Only players who bet this round. */
  seats: Record<number, TableSeat>;
  /** Whose move it is. */
  turn: { seat: number; hand: number } | null;
};

export class TableRuleError extends Error {}

const cardValue = (c: Card) => (c[0] === "A" ? 11 : "TJQK".includes(c[0]) ? 10 : Number(c[0]));
const seatOrder = (s: TableBjState) =>
  Object.keys(s.seats)
    .map(Number)
    .sort((a, b) => a - b);

export function newTableRound(round: number): TableBjState {
  return { round, phase: "betting", shoe: [], dealer: [], seats: {}, turn: null };
}

/** A player puts their bet down for this round (once). */
export function placeTableBet(prev: TableBjState, seat: number, userId: string, amount: number): TableBjState {
  if (prev.phase !== "betting") throw new TableRuleError("Bets are closed for this round.");
  if (prev.seats[seat]) throw new TableRuleError("You have already bet this round.");
  const state = structuredClone(prev);
  state.seats[seat] = { userId, bet: amount, hands: [] };
  return state;
}

/** Deals everyone who bet. If the dealer or every player has blackjack, it is already over. */
export function dealTable(prev: TableBjState, shoe: Card[]): TableBjState {
  const state = structuredClone(prev);
  state.shoe = shoe.slice();
  const order = seatOrder(state);
  if (order.length === 0) throw new TableRuleError("Nobody has bet.");
  const take = () => state.shoe.pop()!;
  for (const seat of order) state.seats[seat].hands = [{ cards: [take()], bet: state.seats[seat].bet, doubled: false, done: false, split: false }];
  state.dealer = [take()];
  for (const seat of order) state.seats[seat].hands[0].cards.push(take());
  state.dealer.push(take());
  state.phase = "playing";
  for (const seat of order) if (isBlackjack(state.seats[seat].hands[0].cards)) state.seats[seat].hands[0].done = true;
  if (isBlackjack(state.dealer)) return settleTable(state); // the dealer peeks
  return advanceTurn(state);
}

/** What the player on turn may do. Balance is checked when the extra chips are taken. */
export function tableActions(state: TableBjState): BjAction[] {
  if (state.phase !== "playing" || !state.turn) return [];
  const seat = state.seats[state.turn.seat];
  const hand = seat.hands[state.turn.hand];
  const actions: BjAction[] = ["hit", "stand"];
  if (hand.cards.length === 2) {
    actions.push("double");
    const aces = hand.cards[0][0] === "A";
    if (seat.hands.length < MAX_HANDS && cardValue(hand.cards[0]) === cardValue(hand.cards[1]) && !(hand.split && aces)) {
      actions.push("split");
    }
  }
  return actions;
}

/** Chips the move takes from the player's balance (doubling or splitting). */
export function tableExtraStake(state: TableBjState, action: BjAction): number {
  if (!state.turn || (action !== "double" && action !== "split")) return 0;
  return state.seats[state.turn.seat].hands[state.turn.hand].bet;
}

/** The player in `seat` makes a move on their current hand. */
export function actAtTable(prev: TableBjState, seat: number, action: BjAction): TableBjState {
  if (!prev.turn || prev.turn.seat !== seat) throw new TableRuleError("It is not your turn.");
  if (!tableActions(prev).includes(action)) throw new TableRuleError("You cannot do that now.");
  const state = structuredClone(prev);
  const player = state.seats[seat];
  const hand = player.hands[state.turn!.hand];
  const take = () => state.shoe.pop()!;
  switch (action) {
    case "hit":
      hand.cards.push(take());
      if (handTotal(hand.cards).total >= 21) hand.done = true;
      break;
    case "stand":
      hand.done = true;
      break;
    case "double":
      hand.bet *= 2;
      hand.doubled = true;
      hand.cards.push(take());
      hand.done = true;
      break;
    case "split": {
      const aces = hand.cards[0][0] === "A";
      const second: TableHand = { cards: [hand.cards[1]], bet: hand.bet, doubled: false, done: false, split: true };
      hand.cards = [hand.cards[0], take()];
      hand.split = true;
      second.cards.push(take());
      player.hands.splice(state.turn!.hand + 1, 0, second);
      for (const h of [hand, second]) if (aces || handTotal(h.cards).total === 21) h.done = true;
      break;
    }
  }
  return advanceTurn(state);
}

/** Time ran out for the player on turn: their hand stands. */
export function timeoutTurn(prev: TableBjState): TableBjState {
  if (!prev.turn) return prev;
  const state = structuredClone(prev);
  state.seats[state.turn!.seat].hands[state.turn!.hand].done = true;
  return advanceTurn(state);
}

/** Next unfinished hand in seat order, or the dealer and the results. */
function advanceTurn(state: TableBjState): TableBjState {
  for (const seat of seatOrder(state)) {
    const i = state.seats[seat].hands.findIndex((h) => !h.done);
    if (i >= 0) {
      state.turn = { seat, hand: i };
      return state;
    }
  }
  return settleTable(state);
}

function settleTable(state: TableBjState): TableBjState {
  state.turn = null;
  state.phase = "result";
  const dealerBj = isBlackjack(state.dealer);
  const hands = seatOrder(state).flatMap((s) => state.seats[s].hands);
  // The dealer only draws if some hand is still alive and not a natural.
  const live = hands.some((h) => handTotal(h.cards).total <= 21 && !(isBlackjack(h.cards) && !h.split));
  if (live && !dealerBj) while (handTotal(state.dealer).total < 17) state.dealer.push(state.shoe.pop()!);
  const dealer = handTotal(state.dealer).total;
  for (const h of hands) {
    h.done = true;
    const total = handTotal(h.cards).total;
    const natural = isBlackjack(h.cards) && !h.split;
    const set = (outcome: HandOutcome, payout: number) => Object.assign(h, { outcome, payout });
    if (total > 21) set("bust", 0);
    else if (dealerBj) set(natural ? "push" : "lose", natural ? h.bet : 0);
    else if (natural) set("blackjack", h.bet + Math.floor((h.bet * 3) / 2));
    else if (dealer > 21 || total > dealer) set("win", h.bet * 2);
    else if (total === dealer) set("push", h.bet);
    else set("lose", 0);
  }
  return state;
}

/** Chips each player gets back at the end (stake included), by user id. */
export function tablePayouts(state: TableBjState): Record<string, number> {
  const out: Record<string, number> = {};
  for (const seat of seatOrder(state)) {
    const p = state.seats[seat];
    out[p.userId] = (out[p.userId] ?? 0) + p.hands.reduce((a, h) => a + (h.payout ?? 0), 0);
  }
  return out;
}

export type TableBjView = {
  game: "blackjack";
  round: number;
  phase: TableBjState["phase"];
  dealer: (Card | null)[];
  dealerTotal: number | null;
  seats: Record<number, { userId: string; bet: number; hands: (TableHand & { total: number; soft: boolean })[] }>;
  turn: TableBjState["turn"];
  actions: BjAction[];
};

/** What everyone at the table may see. */
export function toTableView(state: TableBjState): TableBjView {
  const over = state.phase === "result";
  const seats: TableBjView["seats"] = {};
  for (const seat of seatOrder(state)) {
    const p = state.seats[seat];
    seats[seat] = { userId: p.userId, bet: p.bet, hands: p.hands.map((h) => ({ ...h, cards: h.cards.slice(), ...handTotal(h.cards) })) };
  }
  return {
    game: "blackjack",
    round: state.round,
    phase: state.phase,
    dealer: over ? state.dealer.slice() : state.dealer.length ? [state.dealer[0], null] : [],
    dealerTotal: over && state.dealer.length ? handTotal(state.dealer).total : null,
    seats,
    turn: state.turn,
    actions: tableActions(state),
  };
}
