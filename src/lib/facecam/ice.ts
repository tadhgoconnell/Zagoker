import "server-only";
import { turnConfig } from "@/lib/env.server";
import { cleanIceServers, type IceServer } from "./ice-servers";

/** Always available: Cloudflare's public STUN server (finds direct routes). */
const STUN: IceServer[] = [{ urls: "stun:stun.cloudflare.com:3478" }];

/** Credentials last this long; a table session rarely needs longer. */
const TTL_SECONDS = 6 * 60 * 60;

/** STUN plus, when configured, short-lived Cloudflare TURN relay credentials. */
export async function iceServers(): Promise<{ iceServers: IceServer[]; relay: boolean }> {
  const turn = turnConfig();
  if (!turn) return { iceServers: STUN, relay: false };
  try {
    const res = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(turn.keyId)}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${turn.apiToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: TTL_SECONDS }),
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!res.ok) throw new Error(`TURN credentials request failed: ${res.status}`);
    const servers = cleanIceServers(((await res.json()) as { iceServers?: unknown }).iceServers);
    const relay = servers.some((s) => [s.urls].flat().some((u) => u.startsWith("turn")));
    if (!relay) throw new Error("TURN credentials response had no relay servers");
    return { iceServers: servers, relay };
  } catch (e) {
    // Never fail the table: fall back to direct connections only.
    console.error("Face cam relay unavailable:", e instanceof Error ? e.message : e);
    return { iceServers: STUN, relay: false };
  }
}
