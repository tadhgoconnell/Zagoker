import type { NextRequest } from "next/server";
import { api, body } from "@/lib/api/http";
import { tableDatabaseStore } from "@/lib/casino/table-db";
import { tableBet, tableBetSchema } from "@/lib/casino/table-service";
import { casinoSnapshot, casinoTableIdFrom } from "@/lib/casino/table-snapshot";

/** Bet: a blackjack stake, or chips on the roulette board. They leave the balance now. */
export function POST(request: NextRequest, ctx: RouteContext<"/api/casino/tables/[id]/bet">) {
  return api(request, async (c) => {
    const tableId = casinoTableIdFrom((await ctx.params).id);
    const input = await body(request, tableBetSchema);
    await tableBet(tableDatabaseStore, tableId, c.user.id, input);
    return casinoSnapshot(c, tableId);
  });
}
