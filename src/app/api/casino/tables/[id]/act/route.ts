import type { NextRequest } from "next/server";
import { api, body } from "@/lib/api/http";
import { tableDatabaseStore } from "@/lib/casino/table-db";
import { tableAct, tableActSchema } from "@/lib/casino/table-service";
import { casinoSnapshot, casinoTableIdFrom } from "@/lib/casino/table-snapshot";

/** Hit, stand, double or split, on your turn at a blackjack table. */
export function POST(request: NextRequest, ctx: RouteContext<"/api/casino/tables/[id]/act">) {
  return api(request, async (c) => {
    const tableId = casinoTableIdFrom((await ctx.params).id);
    const input = await body(request, tableActSchema);
    await tableAct(tableDatabaseStore, tableId, c.user.id, input);
    return casinoSnapshot(c, tableId);
  });
}
