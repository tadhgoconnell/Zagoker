"use client";

import { useState } from "react";
import { PlayingCard } from "@/components/cards/playing-card";
import { ChipFace } from "@/components/table/chip-token";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Facets } from "@/components/ui/facets";
import type { BjAction, HandOutcome } from "@/lib/casino/blackjack";
import { TURN_MS, type TableBjView } from "@/lib/casino/table-blackjack";
import type { CasinoSeat, CasinoTableSnapshot } from "@/lib/casino/table-types";
import type { Card } from "@/lib/poker/cards";
import { cardParts } from "@/lib/poker/display";
import { cn, formatChips } from "@/lib/utils";
import { ChipPicker } from "../chip-picker";
import { useTimeLeft } from "./use-casino-table";

const outcomeText: Record<HandOutcome, string> = { blackjack: "Blackjack!", win: "Win", push: "Push", lose: "Lose", bust: "Bust" };
const actionLabel: Record<BjAction, string> = { hit: "Hit", stand: "Stand", double: "Double", split: "Split" };
const chipFor = (bet: number) => (bet >= 1000 ? 1000 : bet >= 100 ? 100 : 10);

function Cards({ cards, size, label }: { cards: (Card | null)[]; size: "sm" | "md" | "lg"; label: string }) {
  return (
    <div className="flex justify-center" aria-label={label}>
      {cards.map((c, i) => (
        <div key={`${i}:${c ?? "down"}`} className={cn(i > 0 && (size === "lg" ? "-ml-5 sm:-ml-6" : "-ml-2.5"))}>
          <PlayingCard {...(c ? cardParts(c) : { faceDown: true })} size={size} className="animate-deal" />
        </div>
      ))}
    </div>
  );
}

function Outcome({ outcome }: { outcome: HandOutcome }) {
  return (
    <span
      className={cn(
        "animate-fade-up rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase",
        outcome === "win" || outcome === "blackjack"
          ? "bg-accent-400 text-ink-950"
          : outcome === "push"
            ? "bg-ink-600 text-cream"
            : "bg-danger/20 text-danger",
      )}
      data-outcome={outcome}
    >
      {outcomeText[outcome]}
    </span>
  );
}

/** One of the four places at the table: the player, their bet and their hands. */
function SeatBox(props: {
  seatNo: number;
  player: CasinoSeat | null;
  view: TableBjView;
  isMe: boolean;
  turnLeft: number | null;
  canSit: boolean;
  onSit: () => void;
  onInvite: (() => void) | null;
}) {
  const { view, player } = props;
  const inRound = view.seats[props.seatNo];
  // Someone who stood up mid-round still plays out their bet.
  const shownHands = inRound?.hands ?? [];
  const onTurn = view.turn?.seat === props.seatNo;
  return (
    <div
      data-seat={props.seatNo}
      className={cn(
        "relative flex min-h-44 flex-col items-center gap-2 rounded-2xl border p-2.5 transition-colors",
        onTurn ? "border-accent-400 bg-ink-950/45 ring-2 ring-accent-400/50" : "border-cream/10 bg-ink-950/25",
        props.isMe && !onTurn && "border-accent-400/40",
      )}
    >
      {player ? (
        <div className="flex w-full items-center gap-2">
          <Avatar avatar={player.avatar} photo={player.photo} username={player.username} size="sm" />
          <p className="min-w-0 flex-1 truncate text-sm font-semibold text-cream">
            {player.username}
            {props.isMe && <span className="ml-1 text-xs font-normal text-accent-300">(you)</span>}
          </p>
          {props.onInvite && (
            <button
              type="button"
              onClick={props.onInvite}
              className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-mist hover:bg-ink-700 hover:text-cream"
              aria-label={`Invite ${player.username} to your party`}
              data-invite={props.seatNo}
            >
              + Party
            </button>
          )}
        </div>
      ) : inRound ? (
        <p className="text-xs text-mist">Left the table</p>
      ) : props.canSit ? (
        <Button size="sm" variant="secondary" onClick={props.onSit} className="mt-auto mb-auto" data-sit={props.seatNo}>
          Sit here
        </Button>
      ) : (
        <p className="m-auto text-xs text-cream/40">Empty seat</p>
      )}

      {shownHands.length > 0 && (
        <div className="flex flex-wrap items-end justify-center gap-2">
          {shownHands.map((h, i) => (
            <div
              key={i}
              data-hand={i}
              className={cn(
                "flex flex-col items-center gap-1 rounded-xl p-1",
                onTurn && view.turn?.hand === i && shownHands.length > 1 && "bg-accent-400/15 ring-1 ring-accent-400/70",
              )}
            >
              <Cards cards={h.cards} size="sm" label={`${player?.username ?? "Player"} hand ${i + 1}`} />
              <div className="flex items-center gap-1 text-xs">
                <span className="rounded bg-ink-950/70 px-1.5 font-mono font-semibold text-cream">
                  {h.soft && h.total < 21 && view.phase !== "result" ? `${h.total - 10}/${h.total}` : h.total}
                </span>
                {h.outcome && <Outcome outcome={h.outcome} />}
              </div>
            </div>
          ))}
        </div>
      )}

      {inRound && (
        <p className="mt-auto flex items-center gap-1 text-xs text-cream/80" data-bet={inRound.bet}>
          <ChipFace value={chipFor(inRound.bet)} className="size-4" />
          {formatChips(inRound.hands.reduce((a, h) => a + h.bet, 0) || inRound.bet)}
        </p>
      )}

      {onTurn && props.turnLeft !== null && (
        <div className="absolute inset-x-3 bottom-1 h-1 overflow-hidden rounded-full bg-ink-950/60" aria-hidden="true">
          <div
            className={cn("h-full rounded-full transition-[width] duration-200", props.turnLeft < 5000 ? "bg-danger" : "bg-accent-400")}
            style={{ width: `${Math.min(100, (props.turnLeft / TURN_MS) * 100)}%` }}
          />
        </div>
      )}
    </div>
  );
}

export function BlackjackTable({
  snapshot,
  userId,
  clockOffset,
  busy,
  onBet,
  onAct,
  onSit,
  onInvite,
}: {
  snapshot: CasinoTableSnapshot;
  userId: string;
  clockOffset: number;
  busy: boolean;
  onBet: (amount: number) => void;
  onAct: (action: BjAction) => void;
  onSit: (seat: number) => void;
  onInvite: (player: CasinoSeat) => void;
}) {
  const view = snapshot.view as TableBjView;
  const { table, seats, mySeat, balance } = snapshot;
  const [bet, setBet] = useState(0);
  const [lastBet, setLastBet] = useState(0);
  const timeLeft = useTimeLeft(snapshot.deadline, clockOffset);
  const seconds = timeLeft === null ? null : Math.ceil(timeLeft / 1000);

  const mine = mySeat !== null ? view.seats[mySeat] : undefined;
  const myTurn = view.phase === "playing" && mySeat !== null && view.turn?.seat === mySeat && mine?.userId === userId;
  const myHand = myTurn ? mine!.hands[view.turn!.hand] : null;
  const turnName = view.turn ? (seats.find((s) => s.seat_no === view.turn!.seat)?.username ?? "A player") : null;
  const maxBet = Math.min(table.max_bet, balance);
  const myNet = view.phase === "result" && mine ? mine.hands.reduce((a, h) => a + (h.payout ?? 0) - h.bet, 0) : null;

  let status: string;
  if (view.phase === "betting") {
    status = snapshot.deadline ? `Bets close in ${seconds}s` : "Place a bet to start the round";
  } else if (view.phase === "playing") {
    status = myTurn ? `Your turn · ${seconds ?? ""}s` : `${turnName}'s turn${seconds !== null ? ` · ${seconds}s` : ""}`;
  } else {
    status = `Next round in ${seconds ?? 0}s`;
  }

  const place = (amount: number) => {
    setLastBet(amount);
    setBet(0);
    onBet(amount);
  };

  return (
    <div className="space-y-5">
      <div className="relative overflow-hidden rounded-[2rem] border border-ink-600 bg-felt-700 px-2 py-5 sm:px-6 sm:py-7">
        <Facets seed={19} cols={8} rows={6} strength={0.08} />
        <div className="relative flex flex-col items-center gap-5">
          <div className="flex flex-col items-center gap-2" data-dealer>
            <p className="text-xs font-semibold tracking-[0.2em] text-cream/70 uppercase">
              Dealer
              {view.dealerTotal !== null && <span className="ml-2 font-mono tracking-normal text-cream">{view.dealerTotal}</span>}
            </p>
            {view.dealer.length ? <Cards cards={view.dealer} size="lg" label="Dealer's cards" /> : <div className="h-23" />}
          </div>

          <p
            className={cn(
              "rounded-full px-4 py-1 text-sm font-semibold",
              myTurn ? "animate-pop bg-accent-400 text-ink-950" : "bg-ink-950/50 text-cream",
            )}
            aria-live="polite"
            data-status={view.phase}
          >
            {status}
          </p>

          <div className="grid w-full grid-cols-2 gap-2 sm:gap-3 md:grid-cols-4">
            {Array.from({ length: table.seats }, (_, seatNo) => {
              const player = seats.find((s) => s.seat_no === seatNo) ?? null;
              const isMe = player?.user_id === userId;
              return (
                <SeatBox
                  key={seatNo}
                  seatNo={seatNo}
                  player={player}
                  view={view}
                  isMe={isMe}
                  turnLeft={view.turn?.seat === seatNo ? timeLeft : null}
                  // Move seats between rounds only, so a bet is never stranded.
                  canSit={!player && (mySeat === null || (view.phase !== "playing" && !mine))}
                  onSit={() => onSit(seatNo)}
                  onInvite={player && !isMe && mySeat !== null ? () => onInvite(player) : null}
                />
              );
            })}
          </div>
          <p className="text-center text-[11px] tracking-[0.15em] text-cream/50 uppercase">
            Blackjack pays 3 to 2 · Dealer stands on 17
          </p>
        </div>
      </div>

      {myNet !== null && (
        <p className="animate-fade-up text-center font-display text-2xl font-extrabold tracking-tight" data-result={myNet}>
          {myNet > 0 ? (
            <span className="text-accent-300">You win {formatChips(myNet)}</span>
          ) : myNet === 0 ? (
            <span className="text-cream">Push: your bet is back</span>
          ) : (
            <span className="text-mist">Dealer wins</span>
          )}
        </p>
      )}

      {mySeat === null ? (
        <p className="text-center text-sm text-mist">Take a free seat to play. You can watch until one opens.</p>
      ) : myTurn && myHand ? (
        <div className="flex flex-wrap justify-center gap-3" role="group" aria-label="Your move">
          {(["hit", "stand", "double", "split"] as const).map((a) => {
            const allowed = view.actions.includes(a);
            const extra = a === "double" || a === "split" ? myHand.bet : 0;
            return (
              <Button
                key={a}
                size="lg"
                variant={a === "hit" || a === "stand" ? "primary" : "secondary"}
                disabled={busy || !allowed || extra > balance}
                onClick={() => onAct(a)}
                className="min-w-28"
              >
                {actionLabel[a]}
                {extra > 0 && allowed && <span className="text-xs opacity-70">+{formatChips(extra)}</span>}
              </Button>
            );
          })}
        </div>
      ) : view.phase === "betting" && !mine ? (
        <div className="space-y-4">
          <ChipPicker label="Add chips to your bet" disabledAbove={Math.max(0, maxBet - bet)} onPick={(v) => setBet((b) => b + v)} />
          <div className="flex flex-wrap items-center justify-center gap-3">
            <p className="min-w-32 text-center text-sm text-mist">
              Bet <span className="font-mono text-lg font-semibold text-cream" data-my-bet>{formatChips(bet)}</span>
            </p>
            <Button variant="ghost" size="sm" onClick={() => setBet(0)} disabled={bet === 0}>
              Clear
            </Button>
            {lastBet > 0 && lastBet <= maxBet && bet === 0 && (
              <Button variant="secondary" disabled={busy} onClick={() => place(lastBet)}>
                Same bet ({formatChips(lastBet)})
              </Button>
            )}
            <Button size="lg" disabled={busy || bet < table.min_bet || bet > maxBet} onClick={() => place(bet)} className="min-w-32">
              Place bet
            </Button>
          </div>
        </div>
      ) : (
        <p className="text-center text-sm text-mist">
          {view.phase === "betting"
            ? `Your bet is in. The cards come out when betting closes.`
            : view.phase === "playing"
              ? mine
                ? "Wait for your turn."
                : "You are sitting this round out. Bet when the next one starts."
              : "A new round starts shortly."}
        </p>
      )}

      <p className="text-center text-xs text-slate">
        Bets {formatChips(table.min_bet)} to {formatChips(table.max_bet)} · {Math.round(TURN_MS / 1000)}s a move · Balance{" "}
        <span className="font-mono text-cream" data-balance>{formatChips(balance)}</span>
      </p>
    </div>
  );
}
