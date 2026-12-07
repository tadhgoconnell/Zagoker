/**
 * How bots read the other players. Pure functions, using only what any
 * player at the table can see: the bets made this hand, and the cards shown
 * at showdown in earlier hands. Never a folded or unseen card.
 *
 * Bet reading: an opponent who bets or raises big is more likely to hold a
 * strong hand, so when a bot works out its chances it weights each possible
 * opponent hand by how likely that player would be to bet like this with it.
 *
 * Bluff tracking: each time a player who bet after the flop shows down a
 * weak hand, they look more like a bluffer; strong hands make them look
 * honest. A known bluffer's bets are read less strictly.
 */
import { rankValue, type Card } from "./cards";
import type { ActionRecord } from "./engine";
import { compareHands, evaluateHand, HandCategory, type EvaluatedHand } from "./evaluator";

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Rough strength of two starting cards, 0 (worst) to 1 (aces). */
export function preflopStrength([a, b]: readonly Card[]): number {
  const hi = Math.max(rankValue(a), rankValue(b));
  const lo = Math.min(rankValue(a), rankValue(b));
  if (hi === lo) return 0.5 + (0.5 * (hi - 2)) / 12;
  const suited = a[1] === b[1] ? 0.06 : 0;
  const connected = hi - lo <= 2 ? 0.04 : 0;
  return clamp((0.6 * (hi - 2)) / 12 + (0.25 * (lo - 2)) / 12 + suited + connected, 0, 0.95);
}

/** Typical strength of each made-hand category after the flop. */
const CATEGORY_STRENGTH: Record<HandCategory, number> = {
  [HandCategory.HighCard]: 0.12,
  [HandCategory.Pair]: 0.4,
  [HandCategory.TwoPair]: 0.7,
  [HandCategory.ThreeOfAKind]: 0.8,
  [HandCategory.Straight]: 0.86,
  [HandCategory.Flush]: 0.9,
  [HandCategory.FullHouse]: 0.95,
  [HandCategory.FourOfAKind]: 0.985,
  [HandCategory.StraightFlush]: 1,
};

/** Rough strength of a hand right now, 0 to 1: the made hand, not draws. */
export function handStrength(
  hole: readonly Card[],
  board: readonly Card[],
  /** The board's own hand on the river, if already worked out (saves time in loops). */
  boardHand: EvaluatedHand | null = board.length === 5 ? evaluateHand(board) : null,
): number {
  if (board.length < 3) return preflopStrength(hole);
  const made = evaluateHand([...hole, ...board]);
  // Everything comes from the board: everyone has it.
  if (boardHand && compareHands(made, boardHand) === 0) return 0.08;
  if (made.category !== HandCategory.Pair) return CATEGORY_STRENGTH[made.category];
  const pair = made.score[1];
  const boardRanks = board.map(rankValue);
  if (boardRanks.filter((r) => r === pair).length >= 2) return 0.2; // the pair is on the board
  return pair >= Math.max(...boardRanks) ? 0.58 : 0.42; // top pair (or an overpair) or a lower one
}

export type Pressure = { kind: "none" | "call" | "raise"; level: number };

/**
 * How hard a player has pushed this hand: whether they only checked, called,
 * or bet and raised, and how big (0 to 1) relative to the pot at the time.
 */
export function pressure(actions: readonly ActionRecord[], seat: number): Pressure {
  let pot = 0;
  let raises = 0;
  let biggest = 0;
  let called = false;
  for (const a of actions) {
    if (a.seat === seat) {
      if (a.type === "bet" || a.type === "raise") {
        raises++;
        biggest = Math.max(biggest, pot > 0 ? a.added / pot : 1);
      } else if (a.type === "call") {
        called = true;
      }
    }
    pot += a.added;
  }
  if (raises > 0) return { kind: "raise", level: clamp(0.3 * raises + 0.4 * biggest, 0, 1) };
  return { kind: called ? "call" : "none", level: 0 };
}

/**
 * What a bot believes an opponent holds, given how they pushed. A mix: with
 * chance `bluff` any hand at all, otherwise a hand drawn by `shape` (strong
 * hands for a big raise). `read` (0 to 1) is how much the bot trusts this
 * over "any two cards". Null: nothing to read (they only checked).
 */
export type Range = { shape: (strength: number) => number; bluff: number; read: number };

export function rangeFor(p: Pressure, bluff: number, read: number): Range | null {
  if (read <= 0 || p.kind === "none") return null;
  if (p.kind === "call") return { shape: (s) => 0.55 + 0.45 * s, bluff: 0, read };
  const k = 1 + 6 * p.level;
  return { shape: (s) => s ** k, bluff, read };
}

/**
 * Relative chance of each possible hand (given its strength) under the range.
 * Each part of the mix is scaled to its share, so "bluffs 15% of the time"
 * means 15% of the weight, however lopsided the strong part is.
 */
export function rangeWeights(r: Range, strengths: ArrayLike<number>): Float64Array {
  const out = new Float64Array(strengths.length);
  let sum = 0;
  for (let i = 0; i < strengths.length; i++) sum += out[i] = r.shape(strengths[i]);
  const mean = sum / Math.max(1, strengths.length);
  for (let i = 0; i < out.length; i++) {
    const believed = r.bluff + (1 - r.bluff) * (mean > 0 ? out[i] / mean : 1);
    out[i] = 1 - r.read + r.read * believed;
  }
  return out;
}

/** How much a bot of this difficulty (0 to 10) reads its opponents. */
export const readingSkill = (difficulty: number) => clamp((difficulty - 2) / 8, 0, 1);

/** What the table has learnt about each player, by player id. */
export type Tendencies = Readonly<Record<string, { aggressive: number; bluffs: number }>>;

const PRIOR_BLUFF = 0.15;
const PRIOR_WEIGHT = 3;

/** How often this player seems to bet with a weak hand (0.05 to 0.6). Unknown players: 0.15. */
export function bluffRate(t: Tendencies, playerId: string | undefined): number {
  const seen = playerId ? t[playerId] : undefined;
  if (!seen) return PRIOR_BLUFF;
  return clamp((seen.bluffs + PRIOR_BLUFF * PRIOR_WEIGHT) / (seen.aggressive + PRIOR_WEIGHT), 0.05, 0.6);
}

/**
 * Learns from one finished hand: every shown hand whose owner bet or raised
 * after the flop counts once, as a bluff if it was weak (half for a middling
 * hand). Hands nobody showed teach nothing.
 */
export function learnFromHand(
  t: Tendencies,
  hand: {
    actions: readonly Pick<ActionRecord, "seat" | "street" | "type">[];
    shown: readonly { seat: number; holeCards: readonly Card[] }[];
    board: readonly Card[];
    playerId: (seat: number) => string | undefined;
  },
): Tendencies {
  const out: Record<string, { aggressive: number; bluffs: number }> = { ...t };
  for (const s of hand.shown) {
    const pushed = hand.actions.some(
      (a) => a.seat === s.seat && a.street !== "preflop" && (a.type === "bet" || a.type === "raise"),
    );
    const id = hand.playerId(s.seat);
    if (!pushed || !id || s.holeCards.length !== 2 || hand.board.length < 3) continue;
    const strength = handStrength(s.holeCards, hand.board);
    const prev = out[id] ?? { aggressive: 0, bluffs: 0 };
    out[id] = { aggressive: prev.aggressive + 1, bluffs: prev.bluffs + (strength < 0.25 ? 1 : strength < 0.45 ? 0.5 : 0) };
  }
  return out;
}
