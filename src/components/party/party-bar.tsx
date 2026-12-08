"use client";

import { Crown, LogOut, Users, X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import type { AvatarKey } from "@/config/avatars";
import { acceptPartyInvite, declinePartyInvite, leaveParty, reportPartyLocation } from "@/lib/party/client";
import { photoUrl } from "@/lib/photos";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

type Party = {
  id: string;
  leader_id: string;
  location_kind: "poker" | "casino" | null;
  location_id: string | null;
  location_code: string | null;
  location_label: string | null;
  location_at: string | null;
  /** Set on loading: the leader sat there recently enough to offer following. */
  fresh?: boolean;
};
type Member = { user_id: string; profiles: { username: string; avatar: AvatarKey; avatar_path: string | null } | null };
type Invite = { id: string; created_at: string; from: { username: string } | null };

/** Invitations and follow offers older than this are not shown. */
const FRESH_MS = 10 * 60_000;

/** Which table this page shows, if any. */
function tableOnPage(pathname: string): { kind: "poker" | "casino"; id: string } | null {
  const casino = /^\/casino\/([a-z0-9-]{1,40})$/.exec(pathname);
  if (casino) return { kind: "casino", id: casino[1] };
  const poker = /^\/table\/([0-9a-f-]{36})$/.exec(pathname);
  return poker ? { kind: "poker", id: poker[1] } : null;
}

const DISMISSED_KEY = "zagoker:party-dismissed";
function readDismissed(): string | null {
  try {
    return sessionStorage.getItem(DISMISSED_KEY);
  } catch {
    return null;
  }
}

/**
 * Parties, for a signed-in player: a pop-up when someone invites them, an
 * offer to follow when the party leader sits at another table, and a party
 * button (bottom left) listing the members. The leader's table pages report
 * where they are; the database checks it.
 */
export function PartyBar({ userId }: { userId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [party, setParty] = useState<Party | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(readDismissed);
  const loadSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    const supabase = createClient();
    const since = new Date(Date.now() - FRESH_MS).toISOString();
    // Row Level Security returns only the caller's own party and invitations.
    const [p, m, i] = await Promise.all([
      supabase.from("parties").select("*").maybeSingle(),
      supabase.from("party_members").select("user_id, profiles(username, avatar, avatar_path)").order("joined_at"),
      supabase
        .from("party_invites")
        .select("id, created_at, from:profiles!party_invites_from_user_fkey(username)")
        .eq("to_user", userId)
        .gte("created_at", since)
        .order("created_at", { ascending: false }),
    ]);
    if (seq !== loadSeq.current) return;
    if (!p.error) {
      const row = (p.data as Party | null) ?? null;
      setParty(row && { ...row, fresh: !!row.location_at && Date.now() - Date.parse(row.location_at) < FRESH_MS });
    }
    if (!m.error) setMembers((m.data as unknown as Member[]) ?? []);
    if (!i.error) setInvites((i.data as unknown as Invite[]) ?? []);
  }, [userId]);

  // Live updates, with a slow poll as a safety net.
  useEffect(() => {
    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 150);
    };
    const channel = supabase
      .channel(`party:${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "parties" }, soon)
      .on("postgres_changes", { event: "*", schema: "public", table: "party_members" }, soon)
      .on("postgres_changes", { event: "*", schema: "public", table: "party_invites" }, soon);
    let cancelled = false;
    void supabase.realtime.setAuth().then(() => {
      if (!cancelled) channel.subscribe((state) => state === "SUBSCRIBED" && soon());
    });
    const first = setTimeout(() => void load(), 0);
    const poll = setInterval(() => void load(), 30_000);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(first);
      clearInterval(poll);
      void supabase.removeChannel(channel);
    };
  }, [userId, load]);

  // The leader's table page tells the party where they are (checked again every 15 s,
  // in case they sat down after the page opened).
  const here = tableOnPage(pathname);
  const isLeader = party?.leader_id === userId;
  const hereKey = here ? `${here.kind}:${here.id}` : null;
  useEffect(() => {
    if (!isLeader || !hereKey) return;
    const [kind, id] = hereKey.split(":") as ["poker" | "casino", string];
    void reportPartyLocation(kind, id);
    const timer = setInterval(() => void reportPartyLocation(kind, id), 15_000);
    return () => clearInterval(timer);
  }, [isLeader, hereKey]);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(t);
  }, [message]);

  const leader = members.find((m) => m.user_id === party?.leader_id);
  const leaderName = leader?.profiles?.username ?? "The party leader";
  const invite = invites[0];
  const followable =
    party &&
    !isLeader &&
    party.location_kind &&
    party.location_id &&
    party.location_at &&
    party.location_at !== dismissed &&
    party.fresh &&
    !(here?.kind === party.location_kind && here.id === party.location_id);

  const dismiss = () => {
    if (!party?.location_at) return;
    setDismissed(party.location_at);
    try {
      sessionStorage.setItem(DISMISSED_KEY, party.location_at);
    } catch {
      // Private browsing: the offer may come back after a reload.
    }
  };

  const follow = () => {
    if (!party?.location_id) return;
    dismiss();
    if (party.location_kind === "casino") router.push(`/casino/${party.location_id}?sit=1`);
    else router.push(party.location_code ? `/join/${party.location_code}` : `/table/${party.location_id}`);
  };

  const respond = async (accept: boolean) => {
    if (!invite) return;
    setBusy(true);
    const res = accept ? await acceptPartyInvite(invite.id) : await declinePartyInvite(invite.id);
    setBusy(false);
    if (!res.ok) setMessage(res.message);
    else if (accept) setMessage(`You joined ${invite.from?.username ?? "their"}'s party.`);
    await load();
  };

  const leave = async () => {
    setBusy(true);
    const res = await leaveParty();
    setBusy(false);
    setOpen(false);
    if (!res.ok) setMessage(res.message);
    await load();
  };

  return (
    <>
      {/* Pop-ups, just under the header. */}
      <div className="pointer-events-none fixed inset-x-0 top-[4.5rem] z-40 flex flex-col items-center gap-2 px-4" aria-live="polite">
        {invite && (
          <div className="pointer-events-auto flex w-full max-w-md animate-fade-up flex-wrap items-center gap-3 rounded-2xl border border-accent-400/60 bg-ink-900/95 p-3 shadow-xl backdrop-blur" data-party-invite>
            <Users className="size-5 shrink-0 text-accent-400" />
            <p className="min-w-0 flex-1 text-sm">
              <span className="font-semibold">{invite.from?.username ?? "A player"}</span> invited you to a party. You can follow
              them from table to table.
            </p>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void respond(false)}>
                No thanks
              </Button>
              <Button size="sm" disabled={busy} onClick={() => void respond(true)}>
                Join party
              </Button>
            </div>
          </div>
        )}
        {followable && (
          <div className="pointer-events-auto flex w-full max-w-md animate-fade-up flex-wrap items-center gap-3 rounded-2xl border border-accent-400/60 bg-ink-900/95 p-3 shadow-xl backdrop-blur" data-party-follow>
            <Crown className="size-5 shrink-0 text-accent-400" />
            <p className="min-w-0 flex-1 text-sm">
              Follow <span className="font-semibold">{leaderName}</span> to <span className="font-semibold">{party.location_label}</span>?
            </p>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={dismiss}>
                Not now
              </Button>
              <Button size="sm" onClick={follow}>
                Follow
              </Button>
            </div>
          </div>
        )}
        {message && (
          <p className="pointer-events-auto animate-fade-up rounded-full bg-ink-800 px-4 py-2 text-sm text-cream shadow-lg">{message}</p>
        )}
      </div>

      {/* The party button and member list, bottom left. */}
      {party && members.length > 1 && (
        <div className="fixed bottom-4 left-4 z-40">
          {open && (
            <div className="mb-2 w-64 animate-fade-up rounded-2xl border border-ink-600 bg-ink-900/95 p-3 shadow-xl backdrop-blur" data-party-panel>
              <div className="mb-2 flex items-center justify-between">
                <p className="text-sm font-semibold">Your party</p>
                <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded p-1 text-mist hover:text-cream">
                  <X className="size-4" />
                </button>
              </div>
              <ul className="space-y-1.5">
                {members.map((m) => (
                  <li key={m.user_id} className="flex items-center gap-2 text-sm">
                    <Avatar avatar={m.profiles?.avatar ?? "spade"} photo={photoUrl(m.profiles?.avatar_path)} size="sm" />
                    <span className="min-w-0 flex-1 truncate">
                      {m.profiles?.username ?? "Player"}
                      {m.user_id === userId && <span className="ml-1 text-xs text-mist">(you)</span>}
                    </span>
                    {m.user_id === party.leader_id && <Crown className="size-4 text-accent-400" aria-label="Leader" />}
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs text-mist">
                {isLeader
                  ? "Where you sit, the party is offered to follow. Tap + Party next to a player at your table to invite them."
                  : `When ${leaderName} sits at another table, you will be asked to follow.`}
              </p>
              <Button size="sm" variant="ghost" className="mt-2 w-full" disabled={busy} onClick={() => void leave()}>
                <LogOut className="size-4" /> Leave party
              </Button>
            </div>
          )}
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            className={cn(
              "flex h-10 items-center gap-2 rounded-full border bg-ink-900/95 px-4 text-sm font-semibold shadow-lg backdrop-blur",
              open ? "border-accent-400 text-accent-300" : "border-ink-600 text-cream hover:border-accent-400",
            )}
            aria-expanded={open}
            data-party-button
          >
            <Users className="size-4 text-accent-400" /> Party · {members.length}
          </button>
        </div>
      )}
    </>
  );
}
