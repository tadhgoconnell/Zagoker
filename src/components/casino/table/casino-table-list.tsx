import { Users } from "lucide-react";
import Link from "next/link";
import { casinoTableList } from "@/lib/casino/table-snapshot";
import { createClient } from "@/lib/supabase/server";
import { cn, formatChips } from "@/lib/utils";

/** The house tables for one game: pick one to sit down with other players. */
export async function CasinoTableList({ game }: { game: "blackjack" | "roulette" }) {
  const tables = await casinoTableList(await createClient(), game);
  if (tables.length === 0) return null;
  return (
    <section aria-labelledby="tables-heading" className="mb-10">
      <h2 id="tables-heading" className="mb-1 font-display text-xl font-bold">
        Tables
      </h2>
      <p className="mb-4 text-sm text-mist">
        {game === "blackjack"
          ? "Play against the dealer with up to three others. Everyone sees every hand."
          : "Bet together for 20 seconds, then one spin pays everyone."}
      </p>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tables.map((t) => {
          const full = t.seated >= t.seats;
          return (
            <li key={t.id}>
              <Link
                href={full ? `/casino/${t.id}` : `/casino/${t.id}?sit=1`}
                className="group flex items-center gap-4 rounded-2xl border border-ink-600 bg-ink-800/70 p-4 transition-colors hover:border-accent-400"
                data-table-link={t.id}
              >
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-cream group-hover:text-accent-300">{t.name}</p>
                  <p className="text-xs text-mist">
                    Bets {formatChips(t.min_bet)} to {formatChips(t.max_bet)}
                  </p>
                </div>
                <span className={cn("flex items-center gap-1 text-sm tabular-nums", t.seated ? "text-cream" : "text-mist")}>
                  <Users className="size-4" />
                  {t.seated}/{t.seats}
                </span>
                <span className="rounded-lg bg-accent-400 px-3 py-1.5 text-sm font-semibold text-ink-950">
                  {full ? "Watch" : "Join"}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
