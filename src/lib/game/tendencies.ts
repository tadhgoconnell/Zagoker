import "server-only";
import type { ApiContext } from "@/lib/api/http";
import type { Card } from "@/lib/poker/cards";
import { learnFromHand, type Tendencies } from "@/lib/poker/reads";

/** How many recent hands at the table the bots remember. */
const MEMORY = 40;

type HistoryRow = {
  hand_id: string;
  board: Card[];
  players: { seat: number; id: string }[];
  result: { shown?: { seat: number; holeCards: Card[] }[] } | null;
};
type ActionRow = { hand_id: string; seat_no: number; action: string; street: string };

/**
 * What the bots at this table have learnt about each player from recent
 * showdowns. Read with the caller's own session, so it is exactly the hand
 * history any player at the table can see: bets made and cards shown at
 * showdown, never folded cards. If anything fails, the bots simply know
 * nothing yet.
 */
export async function loadTendencies(supabase: ApiContext["supabase"], tableId: string): Promise<Tendencies> {
  const { data: hands, error } = await supabase
    .from("hand_history")
    .select("hand_id, board, players, result")
    .eq("table_id", tableId)
    .order("hand_number", { ascending: false })
    .limit(MEMORY);
  if (error || !hands) return {};
  const shown = (hands as HistoryRow[]).filter((h) => (h.result?.shown?.length ?? 0) > 0);
  if (shown.length === 0) return {};

  const { data: actions, error: actionsError } = await supabase
    .from("hand_actions")
    .select("hand_id, seat_no, action, street")
    .in("hand_id", shown.map((h) => h.hand_id))
    .in("action", ["bet", "raise"])
    .neq("street", "preflop");
  if (actionsError || !actions) return {};

  let t: Tendencies = {};
  for (const h of shown.reverse()) {
    t = learnFromHand(t, {
      actions: (actions as ActionRow[])
        .filter((a) => a.hand_id === h.hand_id)
        .map((a) => ({ seat: a.seat_no, street: a.street as "flop", type: a.action as "bet" })),
      shown: h.result!.shown!,
      board: h.board,
      playerId: (seat) => h.players.find((p) => p.seat === seat)?.id,
    });
  }
  return t;
}
