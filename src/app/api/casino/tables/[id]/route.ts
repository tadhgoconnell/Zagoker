import type { NextRequest } from "next/server";
import { api } from "@/lib/api/http";
import { casinoSnapshot, casinoTableIdFrom } from "@/lib/casino/table-snapshot";

/** Everything the caller may see about a blackjack or roulette table. */
export function GET(request: NextRequest, ctx: RouteContext<"/api/casino/tables/[id]">) {
  return api(request, async (c) => casinoSnapshot(c, casinoTableIdFrom((await ctx.params).id)));
}
