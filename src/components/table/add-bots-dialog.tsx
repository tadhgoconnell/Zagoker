"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** Bots at live tables are at least this good, so they are hard to farm. */
export const MIN_BOT_LEVEL = 7;

const pill = (active: boolean) =>
  cn(
    "h-10 rounded-lg border text-sm font-semibold transition-colors",
    active ? "border-accent-400 bg-accent-400 text-ink-950" : "border-ink-600 bg-ink-900 text-cream hover:border-accent-400/60",
  );

/**
 * Host: choose how many bots and how good, the same pickers as practice.
 * Bots sit down with the table's buy-in from the house.
 */
export function AddBotsDialog({
  open,
  freeSeats,
  buyIn,
  onAdd,
  onClose,
}: {
  open: boolean;
  freeSeats: number;
  buyIn: string;
  onAdd: (count: number, level: number) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [count, setCount] = useState(1);
  const [level, setLevel] = useState(8);
  const max = Math.max(1, Math.min(8, freeSeats));
  const chosen = Math.min(count, max);

  useEffect(() => {
    const el = ref.current;
    if (open && el && !el.open) el.showModal();
    if (!open && el?.open) el.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      aria-labelledby="add-bots-title"
      className="m-auto w-[min(92vw,28rem)] rounded-xl border border-ink-600 bg-ink-800 p-0 text-cream shadow-panel backdrop:bg-black/70 backdrop:backdrop-blur-sm open:animate-fade-up"
      data-add-bots
    >
      <div className="space-y-6 p-6">
        <div>
          <h2 id="add-bots-title" className="font-display text-2xl font-extrabold tracking-tight">
            Add bots
          </h2>
          <p className="mt-1 text-sm text-mist">
            Each bot sits down with the buy-in ({buyIn}) from the house. Win it and it&apos;s yours.
          </p>
        </div>

        <fieldset>
          <legend className="mb-2 text-sm font-semibold">Number of bots</legend>
          <div className="grid grid-cols-8 gap-1.5">
            {Array.from({ length: 8 }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                type="button"
                disabled={n > max}
                aria-pressed={chosen === n}
                onClick={() => setCount(n)}
                className={cn(pill(chosen === n), "disabled:opacity-30")}
              >
                {n}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate">
            {freeSeats} free {freeSeats === 1 ? "seat" : "seats"} at this table.
          </p>
        </fieldset>

        <fieldset>
          <legend className="mb-2 flex w-full items-baseline justify-between text-sm font-semibold">
            Difficulty
            <span className="font-display text-2xl font-extrabold text-accent-400 tabular-nums">{level}</span>
          </legend>
          <div className="grid grid-cols-4 gap-1.5">
            {[7, 8, 9, 10].map((d) => (
              <button
                key={d}
                type="button"
                aria-label={`Difficulty ${d}`}
                aria-pressed={level === d}
                onClick={() => setLevel(d)}
                className={pill(level === d)}
              >
                {d}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate">
            Bots at real tables play from 7 up: they read their hands well and respect the pot odds.
          </p>
        </fieldset>

        <div className="flex gap-2">
          <Button variant="ghost" className="flex-1" onClick={onClose}>
            Cancel
          </Button>
          <Button className="flex-1" disabled={freeSeats < 1} onClick={() => onAdd(chosen, level)} data-add-bots-confirm>
            Add {chosen} {chosen === 1 ? "bot" : "bots"}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
