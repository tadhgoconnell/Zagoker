/** Cleaning up relay server lists. Pure: no secrets, no network. */

export type IceServer = { urls: string | string[]; username?: string; credential?: string };

/**
 * Port 53 addresses are dropped: browsers tend to stall on them. Accepts the
 * response either as a list of servers or as a single server object.
 */
export function cleanIceServers(raw: unknown): IceServer[] {
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const out: IceServer[] = [];
  for (const s of list) {
    if (!s || typeof s !== "object") continue;
    const { urls, username, credential } = s as Record<string, unknown>;
    const all = (Array.isArray(urls) ? urls : [urls]).filter((u): u is string => typeof u === "string");
    const kept = all.filter((u) => !/:53(\?|$)/.test(u));
    if (kept.length === 0) continue;
    out.push({
      urls: kept,
      ...(typeof username === "string" ? { username } : {}),
      ...(typeof credential === "string" ? { credential } : {}),
    });
  }
  return out;
}
