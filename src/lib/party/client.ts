"use client";

import { fromDatabaseError } from "@/lib/game/errors";
import { createClient } from "@/lib/supabase/client";

/** Party calls straight to the database; each acts only on the signed-in player. */
async function call(fn: string, args: Record<string, unknown> = {}): Promise<{ ok: true } | { ok: false; message: string }> {
  const { error } = await createClient().rpc(fn, args);
  return error ? { ok: false, message: fromDatabaseError(error).message } : { ok: true };
}

export const inviteToParty = (userId: string) => call("party_invite", { p_to: userId });
export const acceptPartyInvite = (inviteId: string) => call("party_accept", { p_invite: inviteId });
export const declinePartyInvite = (inviteId: string) => call("party_decline", { p_invite: inviteId });
export const leaveParty = () => call("party_leave");
export const reportPartyLocation = (kind: "poker" | "casino", id: string) => call("party_set_location", { p_kind: kind, p_id: id });
