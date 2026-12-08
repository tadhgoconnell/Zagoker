"use client";

import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { casinoChips } from "@/lib/casino/limits";
import { colourOf, spotKey, type RouletteBet, type Spot } from "@/lib/casino/roulette";
import { stakeOf, type TableRouletteView } from "@/lib/casino/table-roulette";
import type { CasinoSeat, CasinoTableSnapshot } from "@/lib/casino/table-types";
import { cn, formatChips } from "@/lib/utils";
import { ChipPicker } from "../chip-picker";
import { RouletteBoard } from "../roulette-board";
import { POCKET_FILL, RouletteWheel, restingAngle } from "../roulette-wheel";
import { useTimeLeft } from "./use-casino-table";

const SPIN_MS = 4500;

type Placed = { spot: Spot; amount: number };

const toBet = (p: Placed) => ({ ...p.spot, amount: p.amount }) as RouletteBet;

export function RouletteTable({
  snapshot,
  userId,
  clockOffset,
  busy,
  onBets,
  onSit,
  onInvite,
}: {
  snapshot: CasinoTableSnapshot;
  userId: string;
  clockOffset: number;
  busy: boolean;
  /** Sends bets; resolves true if they were taken. */
  onBets: (bets: RouletteBet[]) => Promise<boolean>;
  onSit: () => void;
  onInvite: (player: CasinoSeat) => void;
}) {
  const view = snapshot.view as TableRouletteView;
  const { table, seats, mySeat, balance } = snapshot;
  const [chip, setChip] = useState<number>(casinoChips[0]);
  const [pending, setPending] = useState<Placed[]>([]);
  const [lastBets, setLastBets] = useState<RouletteBet[]>([]);
  const [error, setError] = useState<string | null>(null);
  const timeLeft = useTimeLeft(snapshot.deadline, clockOffset);
  const seconds = timeLeft === null ? null : Math.ceil(timeLeft / 1000);

  // The wheel: spins when a result arrives, rests where it landed.
  const [rotation, setRotation] = useState(() => (view.number !== null ? restingAngle(view.number) : 0));
  const [spinning, setSpinning] = useState(false);
  const shownRound = useRef(view.phase === "result" ? view.round : -1);
  const [recent, setRecent] = useState<number[]>(() => (view.number !== null ? [view.number] : []));
  useEffect(() => {
    if (view.phase !== "result" || view.number === null || shownRound.current === view.round) return;
    shownRound.current = view.round;
    const n = view.number;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setSpinning(true);
    setRotation((r) => {
      const target = restingAngle(n);
      return r - ((((r - target) % 360) + 360) % 360) - 360 * 5;
    });
    const t = setTimeout(
      () => {
        setSpinning(false);
        setRecent((list) => [n, ...list].slice(0, 12));
      },
      reduce ? 50 : SPIN_MS,
    );
    return () => clearTimeout(t);
  }, [view.phase, view.number, view.round]);

  // Remember what I bet, for "Same again"; drop chips not sent before bets closed.
  const mine = view.bets[userId];
  const [prevMine, setPrevMine] = useState(mine);
  if (mine !== prevMine) {
    setPrevMine(mine);
    if (mine?.length) setLastBets(mine);
  }
  const stage = `${view.round}:${view.phase}`;
  const [prevStage, setPrevStage] = useState(stage);
  if (stage !== prevStage) {
    setPrevStage(stage);
    setPending([]);
  }

  const showResult = view.phase === "result" && !spinning;
  const confirmed = stakeOf(mine);
  const pendingTotal = pending.reduce((a, p) => a + p.amount, 0);
  const room = Math.min(table.max_bet - confirmed, balance) - pendingTotal;
  const stakes = new Map<string, number>();
  for (const b of mine ?? []) stakes.set(spotKey(b), (stakes.get(spotKey(b)) ?? 0) + b.amount);
  for (const p of pending) stakes.set(spotKey(p.spot), (stakes.get(spotKey(p.spot)) ?? 0) + p.amount);
  const myResult = showResult ? view.results[userId] : undefined;
  const canBet = mySeat !== null && view.phase === "betting";

  const tap = (spot: Spot) => {
    if (!canBet) return;
    if (chip > room) {
      setError(
        confirmed + pendingTotal + chip > table.max_bet
          ? `At most ${formatChips(table.max_bet)} chips a spin at this table.`
          : "You do not have enough chips for that.",
      );
      return;
    }
    setError(null);
    setPending((p) => [...p, { spot, amount: chip }]);
  };

  const send = async (bets: RouletteBet[]) => {
    const total = stakeOf(bets);
    if (confirmed + total < table.min_bet) {
      setError(`Put at least ${formatChips(table.min_bet)} chips on the table.`);
      return;
    }
    setError(null);
    if (await onBets(bets)) setPending([]);
  };

  let status: string;
  if (view.phase === "betting") status = snapshot.deadline ? `Bets close in ${seconds}s` : "Place bets to start the spin";
  else if (spinning) status = "No more bets";
  else status = `Next spin in ${seconds ?? 0}s`;

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)] lg:items-start">
      <div className="space-y-4 lg:sticky lg:top-20">
        <p
          className={cn(
            "mx-auto w-fit rounded-full px-4 py-1 text-sm font-semibold",
            view.phase === "betting" && snapshot.deadline && (seconds ?? 99) <= 5 ? "bg-danger/20 text-danger" : "bg-ink-800 text-cream",
          )}
          aria-live="polite"
          data-status={view.phase}
        >
          {status}
        </p>
        <div className="relative mx-auto aspect-square w-full max-w-[22rem] lg:max-w-[min(24rem,calc(100dvh-18rem))]">
          <div
            className="size-full"
            style={{
              transform: `rotate(${rotation}deg)`,
              transition: spinning ? `transform ${SPIN_MS}ms cubic-bezier(0.12, 0.72, 0.2, 1)` : "none",
            }}
            data-wheel
          >
            <RouletteWheel highlight={showResult ? view.number : null} />
          </div>
          <svg viewBox="0 0 20 20" className="absolute top-0 left-1/2 size-6 -translate-x-1/2 -translate-y-1" aria-hidden="true">
            <polygon points="2,2 18,2 10,16" fill="#5ded51" stroke="#0a0c0b" strokeWidth="1" />
          </svg>
        </div>

        <div className="min-h-16 text-center" aria-live="polite">
          {showResult && view.number !== null && (
            <div className="animate-fade-up space-y-1" data-result={view.number}>
              <p className="flex items-center justify-center gap-3 font-display text-3xl font-extrabold">
                <span
                  className="flex size-12 items-center justify-center rounded-full text-cream"
                  style={{ background: POCKET_FILL[colourOf(view.number)] }}
                >
                  {view.number}
                </span>
                <span className="capitalize">{colourOf(view.number)}</span>
              </p>
              {myResult && (
                <p className={cn("font-semibold", myResult.payout > myResult.staked ? "text-accent-300" : "text-mist")} data-net={myResult.payout - myResult.staked}>
                  {myResult.payout > 0 ? `You win ${formatChips(myResult.payout)}` : "No win this time"}
                </p>
              )}
            </div>
          )}
        </div>

        {recent.length > 0 && (
          <div className="flex flex-wrap justify-center gap-1.5" aria-label="Recent numbers">
            {recent.map((n, i) => (
              <span
                key={`${i}:${n}`}
                className="flex size-8 items-center justify-center rounded-full font-mono text-xs font-bold text-cream"
                style={{ background: POCKET_FILL[colourOf(n)] }}
              >
                {n}
              </span>
            ))}
          </div>
        )}

        {/* Everyone at the table and what they have on it. */}
        <ul className="mx-auto max-w-md space-y-1.5" aria-label="Players at the table" data-players>
          {seats.map((p) => {
            const staked = stakeOf(view.bets[p.user_id]);
            const res = showResult ? view.results[p.user_id] : undefined;
            return (
              <li key={p.user_id} className="flex items-center gap-2 rounded-xl bg-ink-800/70 px-3 py-1.5 text-sm">
                <Avatar avatar={p.avatar} photo={p.photo} username={p.username} size="sm" />
                <span className="min-w-0 flex-1 truncate font-semibold">
                  {p.username}
                  {p.user_id === userId && <span className="ml-1 text-xs font-normal text-accent-300">(you)</span>}
                </span>
                {res ? (
                  <span className={cn("font-mono text-xs", res.payout > 0 ? "text-accent-300" : "text-mist")}>
                    {res.payout > 0 ? `+${formatChips(res.payout)}` : `−${formatChips(res.staked)}`}
                  </span>
                ) : staked > 0 ? (
                  <span className="font-mono text-xs text-cream">{formatChips(staked)} on</span>
                ) : null}
                {p.user_id !== userId && mySeat !== null && (
                  <button
                    type="button"
                    onClick={() => onInvite(p)}
                    className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-mist hover:bg-ink-700 hover:text-cream"
                    aria-label={`Invite ${p.username} to your party`}
                    data-invite={p.seat_no}
                  >
                    + Party
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div className="space-y-4">
        {mySeat === null && (
          <div className="flex flex-col items-center gap-2 rounded-2xl border border-ink-600 bg-ink-800/60 p-4 text-center">
            <p className="text-sm text-mist">Sit down to bet. {table.seats - seats.length} of {table.seats} places free.</p>
            <Button onClick={onSit} disabled={busy || seats.length >= table.seats} data-sit>
              Sit down
            </Button>
          </div>
        )}
        <ChipPicker label="Choose a chip" selected={chip} disabledAbove={Infinity} onPick={setChip} />
        <RouletteBoard stakes={stakes} result={showResult ? view.number : null} disabled={!canBet} onBet={tap} />
        {error && <p className="text-center text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button variant="ghost" size="sm" disabled={pending.length === 0} onClick={() => setPending((p) => p.slice(0, -1))}>
            Undo
          </Button>
          <Button variant="ghost" size="sm" disabled={pending.length === 0} onClick={() => setPending([])}>
            Clear
          </Button>
          {pending.length === 0 && confirmed === 0 && lastBets.length > 0 && (
            <Button variant="secondary" size="sm" disabled={busy || !canBet || stakeOf(lastBets) > Math.min(table.max_bet, balance)} onClick={() => void send(lastBets)}>
              Same again ({formatChips(stakeOf(lastBets))})
            </Button>
          )}
          <Button size="lg" disabled={busy || !canBet || pending.length === 0} onClick={() => void send(pending.map(toBet))} className="min-w-36" data-place>
            Place bets{pendingTotal ? ` · ${formatChips(pendingTotal)}` : ""}
          </Button>
        </div>
        {pending.length > 0 && <p className="text-center text-xs text-mist">Chips count once you press Place bets.</p>}
        <p className="text-center text-xs text-slate">
          Single zero · {formatChips(table.min_bet)} to {formatChips(table.max_bet)} a spin · Balance{" "}
          <span className="font-mono text-cream" data-balance>{formatChips(balance)}</span>
          {confirmed > 0 && <> · {formatChips(confirmed)} on the table</>}
        </p>
      </div>
    </div>
  );
}
