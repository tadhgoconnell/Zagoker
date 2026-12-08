"use client";

import { ArrowLeft, DoorOpen, Wifi, WifiOff } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button, ButtonLink } from "@/components/ui/button";
import { routes } from "@/config/site";
import type { BjAction } from "@/lib/casino/blackjack";
import type { RouletteBet } from "@/lib/casino/roulette";
import type { CasinoSeat } from "@/lib/casino/table-types";
import { apiCall } from "@/lib/game/client";
import { inviteToParty } from "@/lib/party/client";
import { formatChips } from "@/lib/utils";
import { BlackjackTable } from "./blackjack-table";
import { RouletteTable } from "./roulette-table";
import { useCasinoTable } from "./use-casino-table";

export function CasinoTableClient({ tableId, userId, autoSit }: { tableId: string; userId: string; autoSit: boolean }) {
  const router = useRouter();
  const { snapshot, status, live, clockOffset, send } = useCasinoTable(tableId);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: "error" | "info" } | null>(null);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  /** Sends one request, shows any error; true if it went through. */
  const run = useCallback(
    async (path: string, body: unknown = {}) => {
      setBusy(true);
      const res = await send(path, body);
      setBusy(false);
      if (!res.ok && res.code !== "stale") setNotice({ text: res.message, tone: "error" });
      if (res.ok && path === "/bet") router.refresh(); // the balance in the header
      return res.ok;
    },
    [send, router],
  );

  // Arriving from the party banner ("Follow"): take a free seat straight away.
  const triedSit = useRef(false);
  useEffect(() => {
    if (!autoSit || triedSit.current || !snapshot || snapshot.mySeat !== null) return;
    triedSit.current = true;
    void run("/sit", {});
    router.replace(`/casino/${tableId}`, { scroll: false });
  }, [autoSit, snapshot, run, router, tableId]);

  // The header balance follows the round's payouts.
  const round = snapshot?.view.round;
  const phase = snapshot?.view.phase;
  useEffect(() => {
    if (phase === "result") router.refresh();
  }, [round, phase, router]);

  const invite = async (player: CasinoSeat) => {
    const res = await inviteToParty(player.user_id);
    setNotice(res.ok ? { text: `Party invite sent to ${player.username}.`, tone: "info" } : { text: res.message, tone: "error" });
  };

  const leave = async () => {
    const game = snapshot?.table.game;
    setBusy(true);
    await apiCall(`/api/casino/tables/${tableId}/stand`, {});
    router.push(game === "roulette" ? routes.roulette : routes.blackjack);
  };

  if (status === "gone") {
    return (
      <div className="mx-auto max-w-md space-y-4 py-16 text-center">
        <h1 className="font-display text-3xl font-extrabold">Table not found</h1>
        <ButtonLink href={routes.lobby} variant="secondary">
          Back to the lobby
        </ButtonLink>
      </div>
    );
  }
  if (!snapshot) {
    return (
      <div className="flex justify-center py-24" aria-busy="true">
        <div className="size-10 animate-spin rounded-full border-2 border-accent-400/30 border-t-accent-400" />
      </div>
    );
  }

  const { table } = snapshot;
  const back = table.game === "roulette" ? routes.roulette : routes.blackjack;

  return (
    <div className="space-y-5" data-casino-table={table.id}>
      <div className="flex flex-wrap items-center gap-3">
        <Link href={back} className="rounded-lg p-2 text-mist hover:bg-ink-800 hover:text-cream" aria-label="All tables">
          <ArrowLeft className="size-5" />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-display text-2xl font-extrabold tracking-tight sm:text-3xl">
            {table.game === "roulette" ? "Roulette" : "Blackjack"} · {table.name}
          </h1>
          <p className="text-xs text-mist">
            {formatChips(table.min_bet)} to {formatChips(table.max_bet)} · {snapshot.seats.length}/{table.seats} seated
          </p>
        </div>
        <span className="flex items-center gap-1 text-xs text-mist" title={live ? "Live" : "Reconnecting"}>
          {live ? <Wifi className="size-4 text-accent-400" /> : <WifiOff className="size-4 text-danger" />}
        </span>
        {snapshot.mySeat !== null && (
          <Button variant="ghost" size="sm" onClick={() => void leave()} disabled={busy}>
            <DoorOpen className="size-4" /> Leave
          </Button>
        )}
      </div>

      {notice && <Alert tone={notice.tone === "error" ? "error" : "success"}>{notice.text}</Alert>}

      {table.game === "blackjack" ? (
        <BlackjackTable
          snapshot={snapshot}
          userId={userId}
          clockOffset={clockOffset}
          busy={busy}
          onBet={(amount) => void run("/bet", { amount })}
          onAct={(action: BjAction) => void run("/act", { action, version: snapshot.version })}
          onSit={(seat) => void run("/sit", { seat })}
          onInvite={(p) => void invite(p)}
        />
      ) : (
        <RouletteTable
          snapshot={snapshot}
          userId={userId}
          clockOffset={clockOffset}
          busy={busy}
          onBets={(bets: RouletteBet[]) => run("/bet", { bets })}
          onSit={() => void run("/sit", {})}
          onInvite={(p) => void invite(p)}
        />
      )}
    </div>
  );
}
