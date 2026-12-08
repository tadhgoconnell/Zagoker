"use client";

import { UserPlus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { inviteToParty } from "@/lib/party/client";

/**
 * "Party" button for a table's top bar: lists the other players at the table,
 * each with an Invite button. The invited player gets a pop-up to join.
 */
export function PartyInviteMenu({
  players,
  onResult,
}: {
  players: { user_id: string; username: string }[];
  onResult: (text: string, ok: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState<ReadonlySet<string>>(new Set());
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  if (players.length === 0) return null;

  const invite = async (p: { user_id: string; username: string }) => {
    const res = await inviteToParty(p.user_id);
    if (res.ok) setSent((s) => new Set(s).add(p.user_id));
    onResult(res.ok ? `Party invite sent to ${p.username}.` : res.message, res.ok);
  };

  return (
    <div ref={ref} className="relative">
      <Button variant="ghost" size="sm" onClick={() => setOpen((o) => !o)} className="px-3" aria-expanded={open} aria-label="Invite to party" data-party-invite-open>
        <UserPlus className="size-4" />
        <span className="hidden md:inline">Party</span>
      </Button>
      {open && (
        <div className="absolute top-full right-0 z-50 mt-2 w-64 rounded-2xl border border-ink-600 bg-ink-900 p-3 shadow-xl">
          <p className="mb-2 text-xs text-mist">Invite someone here to your party. They can then follow you from table to table.</p>
          <ul className="space-y-1">
            {players.map((p) => (
              <li key={p.user_id} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{p.username}</span>
                <Button size="sm" variant="secondary" disabled={sent.has(p.user_id)} onClick={() => void invite(p)}>
                  {sent.has(p.user_id) ? "Sent" : "Invite"}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
