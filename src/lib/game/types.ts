import type { AvatarKey } from "@/config/avatars";
import type { HandView } from "@/lib/poker";

/** Shapes returned by the table API. Safe to import from client components. */

export type TableInfo = {
  id: string;
  name: string;
  owner_id: string;
  is_private: boolean;
  room_code: string;
  max_players: number;
  small_blind: number;
  big_blind: number;
  buy_in: number;
  status: "open" | "closed";
  hand_number: number;
};

export type SeatInfo = {
  seat_no: number;
  /** The player's account, or null for a bot. */
  user_id: string | null;
  /** Bots only: their id (it is their player id in the hand), name, style and difficulty. */
  bot_id?: string | null;
  bot_name?: string | null;
  bot_style?: string | null;
  bot_level?: number | null;
  stack: number;
  status: "active" | "sitting_out" | "leaving";
  profiles: { username: string; avatar: AvatarKey; avatar_path?: string | null; photo?: string | null } | null;
};

export type TableSnapshot = {
  table: TableInfo;
  seats: SeatInfo[];
  mySeat: number | null;
  hand: HandView | null;
  handNumber: number;
  turnDeadline: string | null;
  serverNow: string;
};

export type LobbyTable = {
  id: string;
  name: string;
  max_players: number;
  small_blind: number;
  big_blind: number;
  buy_in: number;
  hand_number: number;
  seated: number;
};

/** A table the viewer hosts, listed in the lobby so they can return to it or delete it. */
export type HostedTable = LobbyTable & { is_private: boolean; room_code: string };

export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; code: string; message: string };
