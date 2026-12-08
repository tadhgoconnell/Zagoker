"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { TableBjView } from "@/lib/casino/table-blackjack";
import type { TableRouletteView } from "@/lib/casino/table-roulette";
import type { CasinoTableSnapshot } from "@/lib/casino/table-types";
import { apiCall } from "@/lib/game/client";
import type { ApiResult } from "@/lib/game/types";
import { createClient } from "@/lib/supabase/client";

type Status = "loading" | "ready" | "gone";

/** The casino_table_state row as Supabase Realtime delivers it: public data only. */
type Pushed = { version?: number; view?: TableBjView | TableRouletteView | null; deadline?: string | null };

/**
 * Keeps a live copy of one blackjack or roulette table.
 *
 * - Realtime pushes the public view whenever the round moves on; it is shown
 *   at once, then the full snapshot (seats, balance) is fetched.
 * - When a timer runs out, the screen asks the server to move the round on
 *   ("tick"). Every screen at the table does this, a little apart; the server
 *   accepts only the first.
 * - Falls back to polling while the live link is down.
 */
export function useCasinoTable(tableId: string) {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState<CasinoTableSnapshot | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [live, setLive] = useState(false);
  /** Server clock minus this device's clock, in ms. */
  const [clockOffset, setClockOffset] = useState(0);
  const [tickRetry, setTickRetry] = useState(0);
  const requestSeq = useRef(0);
  const appliedSeq = useRef(0);
  const url = `/api/casino/tables/${tableId}`;

  /** Applies a snapshot unless a newer state of the round is already showing. */
  const accept = useCallback((next: CasinoTableSnapshot, sentAt: number) => {
    setClockOffset(Date.parse(next.serverNow) - (sentAt + Date.now()) / 2);
    setSnapshot((current) => (current && current.version > next.version ? { ...current, seats: next.seats, mySeat: next.mySeat } : next));
    setStatus("ready");
  }, []);

  /** Handles any API answer that carries a snapshot. */
  const handle = useCallback(
    (res: ApiResult<CasinoTableSnapshot>, seq: number, sentAt: number) => {
      // Answers can arrive out of order; never let an older one overwrite a newer one.
      if (seq < appliedSeq.current) return;
      if (res.ok) {
        appliedSeq.current = seq;
        accept(res.data, sentAt);
      } else if (res.status === 404) {
        setStatus("gone");
      } else if (res.status === 401) {
        router.replace(`/login?next=${encodeURIComponent(`/casino/${tableId}`)}`);
      }
    },
    [accept, router, tableId],
  );

  const refresh = useCallback(async () => {
    const seq = ++requestSeq.current;
    const sentAt = Date.now();
    handle(await apiCall<CasinoTableSnapshot>(url), seq, sentAt);
  }, [handle, url]);

  /** Sends a move; a successful answer is the new snapshot. */
  const send = useCallback(
    async (path: string, body: unknown = {}) => {
      const seq = ++requestSeq.current;
      const sentAt = Date.now();
      const res = await apiCall<CasinoTableSnapshot>(`${url}${path}`, body);
      handle(res, seq, sentAt);
      if (!res.ok && res.code === "stale") void refresh();
      return res;
    },
    [handle, refresh, url],
  );

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`casino:${tableId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "casino_table_state", filter: `table_id=eq.${tableId}` },
        (payload) => {
          const pushed = payload.new as Pushed;
          if (pushed?.view && typeof pushed.version === "number") {
            setSnapshot((current) =>
              current && pushed.version! > current.version
                ? { ...current, version: pushed.version!, view: pushed.view!, deadline: pushed.deadline ?? null }
                : current,
            );
          }
          void refresh(); // seats and balance
        },
      )
      .on("postgres_changes", { event: "*", schema: "public", table: "casino_table_seats" }, (payload) => {
        const row = (payload.new && "table_id" in payload.new ? payload.new : payload.old) as { table_id?: string };
        if (row?.table_id === tableId) void refresh();
      })
      .on("system", {}, (message: { extension?: string; status?: string }) => {
        if (message.extension === "postgres_changes" && message.status === "ok") void refresh();
      });

    let cancelled = false;
    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel.subscribe((state) => {
        setLive(state === "SUBSCRIBED");
        if (state === "SUBSCRIBED") void refresh();
      });
    });
    const resync = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", resync);
    window.addEventListener("online", resync);
    const first = setTimeout(() => void refresh(), 0);
    return () => {
      cancelled = true;
      clearTimeout(first);
      document.removeEventListener("visibilitychange", resync);
      window.removeEventListener("online", resync);
      void supabase.removeChannel(channel);
    };
  }, [tableId, refresh]);

  // Safety net, and it keeps the seat: slow while live, fast while the link is down.
  useEffect(() => {
    const timer = setInterval(() => void refresh(), live ? 15_000 : 2_500);
    return () => clearInterval(timer);
  }, [live, refresh]);

  // Move the round on when its timer runs out (or at once if the player on turn has left).
  const version = snapshot?.version;
  const deadline = snapshot?.deadline ?? null;
  const view = snapshot?.view;
  const seats = snapshot?.seats;
  const mySeat = snapshot?.mySeat ?? null;
  useEffect(() => {
    if (version === undefined || !view || !seats) return;
    const bj = view.game === "blackjack" ? view : null;
    const turnUser = bj?.turn ? bj.seats[bj.turn.seat]?.userId : null;
    const turnLeft = !!bj?.turn && !seats.some((s) => s.seat_no === bj.turn!.seat && s.user_id === turnUser);
    if (!deadline && !turnLeft) return;
    const due = turnLeft ? 0 : Date.parse(deadline!) - (Date.now() + clockOffset);
    // Seated players go first, one after another; watchers only if nobody did.
    const order = mySeat === null ? 1500 + Math.random() * 1000 : seats.findIndex((s) => s.seat_no === mySeat) * 250;
    const timer = setTimeout(
      () => {
        void send("/tick", { version }).then((res) => {
          if (!res.ok && res.code === "not_yet") setTimeout(() => setTickRetry((n) => n + 1), 1000);
        });
      },
      Math.max(0, due) + 350 + order,
    );
    return () => clearTimeout(timer);
  }, [version, deadline, view, seats, mySeat, clockOffset, send, tickRetry]);

  return { snapshot, status, live, clockOffset, refresh, send };
}

/** Milliseconds until `deadline` by the server's clock, updated a few times a second. */
export function useTimeLeft(deadline: string | null, clockOffset: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!deadline) return;
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, [deadline]);
  if (!deadline) return null;
  return Math.max(0, Date.parse(deadline) - (now + clockOffset));
}
