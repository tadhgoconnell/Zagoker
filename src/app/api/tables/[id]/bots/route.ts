import type { NextRequest } from "next/server";
import { z } from "zod";
import { api, body, tableIdFrom, unwrap } from "@/lib/api/http";
import { resolveAbsent } from "@/lib/game/service";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("add"), count: z.number().int().min(1).max(8), level: z.number().int().min(7).max(10) }),
  z.object({ action: z.literal("remove"), seat: z.number().int().min(0).max(8) }),
]);

/**
 * Host only (the database checks): seat bots, house funded, at difficulty
 * 7 to 10, or send one away. A bot removed mid-hand is folded at its turn.
 */
export function POST(request: NextRequest, ctx: RouteContext<"/api/tables/[id]/bots">) {
  return api(request, async ({ supabase }) => {
    const tableId = tableIdFrom((await ctx.params).id);
    const input = await body(request, schema);
    if (input.action === "add") {
      const added = unwrap(
        await supabase.rpc("add_bots", { p_table_id: tableId, p_count: input.count, p_level: input.level }),
      );
      return { added };
    }
    const result = unwrap(await supabase.rpc("remove_bot", { p_table_id: tableId, p_seat: input.seat }));
    if (result === "leaving") await resolveAbsent(tableId);
    return { result };
  });
}
