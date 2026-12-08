import type { NextRequest } from "next/server";
import { z } from "zod";
import { api, body, unwrap } from "@/lib/api/http";
import { casinoSnapshot, casinoTableIdFrom } from "@/lib/casino/table-snapshot";

const schema = z.object({ seat: z.number().int().min(0).max(7).nullable().optional() });

/** Sit down (in the seat asked for, or the first free one). No chips change hands. */
export function POST(request: NextRequest, ctx: RouteContext<"/api/casino/tables/[id]/sit">) {
  return api(request, async (c) => {
    const tableId = casinoTableIdFrom((await ctx.params).id);
    const input = await body(request, schema);
    unwrap(await c.supabase.rpc("casino_sit", { p_table_id: tableId, p_seat: input.seat ?? null }));
    return casinoSnapshot(c, tableId);
  });
}
