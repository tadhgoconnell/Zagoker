import "server-only";
import { createClient } from "@supabase/supabase-js";
import { cacheLife } from "next/cache";
import { isSupabaseConfigured, publicEnv } from "@/lib/env";

/**
 * The top three players by chips (the leaderboard's "Most chips", chips at
 * tables included), lowercased usernames: [gold, silver, bronze].
 * Cached for about a minute, so pages do not each ask the database.
 */
export async function getMedalists(): Promise<string[]> {
  "use cache";
  cacheLife("minutes");
  if (!isSupabaseConfigured()) return [];
  const supabase = createClient(publicEnv.supabaseUrl, publicEnv.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.rpc("get_leaderboard", { p_sort: "chips", p_limit: 3 });
  if (error || !Array.isArray(data)) return [];
  return (data as { username: string }[]).map((r) => r.username.toLowerCase());
}
