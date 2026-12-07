import type { NextRequest } from "next/server";
import { z } from "zod";
import { api, body, tableIdFrom, unwrap } from "@/lib/api/http";
import { GameError } from "@/lib/game/errors";
import { botMove } from "@/lib/game/service";
import { loadTendencies } from "@/lib/game/tendencies";

const schema = z.object({ version: z.number().int().min(0) });

/**
 * Ask the server to play the bot whose turn it is. Anyone who can see the
 * table may ask; the server decides whether it really is a bot's turn and
 * whether the bot has thought long enough.
 */
export function POST(request: NextRequest, ctx: RouteContext<"/api/tables/[id]/bot-move">) {
  return api(request, async ({ supabase }) => {
    const tableId = tableIdFrom((await ctx.params).id);
    const input = await body(request, schema);
    const visible = unwrap(await supabase.from("poker_tables").select("id").eq("id", tableId).maybeSingle());
    if (!visible) throw new GameError("table_not_found", 404, "This table does not exist or has closed.");
    await botMove(tableId, input.version, () => loadTendencies(supabase, tableId));
  });
}
