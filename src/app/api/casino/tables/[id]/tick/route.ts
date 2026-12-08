import type { NextRequest } from "next/server";
import { api, body } from "@/lib/api/http";
import { tableDatabaseStore } from "@/lib/casino/table-db";
import { tableTick, tableTickSchema } from "@/lib/casino/table-service";
import { casinoSnapshot, casinoTableIdFrom } from "@/lib/casino/table-snapshot";
import { secureRandomInt } from "@/lib/poker/secure-random";

/**
 * A timer at the table has run out: deal, spin, stand a hand or start the
 * next round. Anyone watching may ask; the server checks the clock itself.
 */
export function POST(request: NextRequest, ctx: RouteContext<"/api/casino/tables/[id]/tick">) {
  return api(request, async (c) => {
    const tableId = casinoTableIdFrom((await ctx.params).id);
    const input = await body(request, tableTickSchema);
    await tableTick(tableDatabaseStore, tableId, input.version, secureRandomInt);
    return casinoSnapshot(c, tableId);
  });
}
