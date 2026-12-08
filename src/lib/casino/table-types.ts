import type { AvatarKey } from "@/config/avatars";
import type { TableBjView } from "./table-blackjack";
import type { TableRouletteView } from "./table-roulette";
import type { CasinoTableInfo } from "./table-service";

/** Shapes returned by the casino table API. Safe to import from client components. */

export type CasinoSeat = {
  seat_no: number;
  user_id: string;
  username: string;
  avatar: AvatarKey;
  photo: string | null;
};

export type CasinoTableSnapshot = {
  table: CasinoTableInfo;
  seats: CasinoSeat[];
  mySeat: number | null;
  version: number;
  view: TableBjView | TableRouletteView;
  deadline: string | null;
  /** The caller's chips. */
  balance: number;
  /** Server clock, so the browser can correct for its own clock being off. */
  serverNow: string;
};

/** A row in the table list on /blackjack and /roulette. */
export type CasinoTableListing = CasinoTableInfo & { seated: number };

export const casinoTableIdPattern = /^[a-z0-9-]{1,40}$/;
