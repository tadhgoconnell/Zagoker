import "server-only";
import { defaultAvatar, type AvatarKey } from "@/config/avatars";
import { type ApiContext, unwrap } from "@/lib/api/http";
import { GameError } from "@/lib/game/errors";
import { photoUrl } from "@/lib/photos";
import type { SupabaseClient } from "@supabase/supabase-js";
import { tableDatabaseStore } from "./table-db";
import { tableView } from "./table-service";
import { casinoTableIdPattern, type CasinoTableListing, type CasinoTableSnapshot } from "./table-types";

const notFound = () => new GameError("table_not_found", 404, "There is no such table.");

export function casinoTableIdFrom(value: string): string {
  if (!casinoTableIdPattern.test(value)) throw notFound();
  return value;
}

type SeatRow = {
  seat_no: number;
  user_id: string;
  profiles: { username: string; avatar: AvatarKey; avatar_path: string | null } | null;
};

/**
 * Everything the caller may see about a casino table, plus their balance.
 * Asking for it keeps the caller's seat (the screen asks every few seconds).
 */
export async function casinoSnapshot({ user, supabase }: ApiContext, tableId: string): Promise<CasinoTableSnapshot> {
  const [data, seatRes, profile] = await Promise.all([
    tableDatabaseStore.load(tableId),
    supabase
      .from("casino_table_seats")
      .select("seat_no, user_id, profiles(username, avatar, avatar_path)")
      .eq("table_id", tableId)
      .order("seat_no"),
    supabase.from("profiles").select("chips").eq("id", user.id).single(),
    // Keeps the seat; a failure here must not break the table.
    supabase.rpc("casino_touch", { p_table_id: tableId }).then(
      () => undefined,
      () => undefined,
    ),
  ]);
  if (!data) throw notFound();
  // The server's list leaves out seats nobody has looked at for 90 seconds.
  const live = new Set(data.seats.map((s) => `${s.seat_no}:${s.user_id}`));
  const seats = ((unwrap(seatRes) ?? []) as unknown as SeatRow[])
    .filter((s) => live.has(`${s.seat_no}:${s.user_id}`))
    .map((s) => ({
      seat_no: s.seat_no,
      user_id: s.user_id,
      username: s.profiles?.username ?? "Player",
      avatar: s.profiles?.avatar ?? defaultAvatar,
      photo: photoUrl(s.profiles?.avatar_path),
    }));
  return {
    table: data.table,
    seats,
    mySeat: seats.find((s) => s.user_id === user.id)?.seat_no ?? null,
    version: data.version,
    view: tableView(data),
    deadline: data.deadline,
    balance: Number(unwrap(profile)?.chips ?? 0),
    serverNow: new Date().toISOString(),
  };
}

/** The house tables of one game, with how many players sit at each. */
export async function casinoTableList(supabase: SupabaseClient, game: "blackjack" | "roulette"): Promise<CasinoTableListing[]> {
  const cutoff = new Date(Date.now() - 90_000).toISOString();
  const [tables, seats] = await Promise.all([
    supabase.from("casino_tables").select("id, game, name, min_bet, max_bet, seats").eq("game", game).order("sort"),
    supabase.from("casino_table_seats").select("table_id").gte("last_seen_at", cutoff),
  ]);
  if (tables.error || seats.error) return [];
  const count = new Map<string, number>();
  for (const s of seats.data) count.set(s.table_id, (count.get(s.table_id) ?? 0) + 1);
  return tables.data.map((t) => ({ ...t, seated: count.get(t.id) ?? 0 }));
}
