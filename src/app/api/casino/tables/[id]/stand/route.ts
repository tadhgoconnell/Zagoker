import type { NextRequest } from "next/server";
import { api, unwrap } from "@/lib/api/http";
import { casinoTableIdFrom } from "@/lib/casino/table-snapshot";

/** Stand up. A bet already placed this round still plays out. */
export function POST(request: NextRequest, ctx: RouteContext<"/api/casino/tables/[id]/stand">) {
  return api(request, async ({ supabase }) => {
    const tableId = casinoTableIdFrom((await ctx.params).id);
    unwrap(await supabase.rpc("casino_stand", { p_table_id: tableId }));
  });
}
