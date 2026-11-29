import type { NextRequest } from "next/server";
import { api, tableIdFrom, unwrap } from "@/lib/api/http";
import { GameError } from "@/lib/game/errors";
import { iceServers } from "@/lib/facecam/ice";

/**
 * Connection details for face cams: only for players seated at this table,
 * and only at private tables (the database decides). Relay credentials are
 * short-lived and never cached.
 */
export function GET(request: NextRequest, ctx: RouteContext<"/api/tables/[id]/ice">) {
  return api(request, async ({ supabase }) => {
    const tableId = tableIdFrom((await ctx.params).id);
    const allowed = unwrap(await supabase.rpc("can_use_face_cam", { p_table_id: tableId }));
    if (!allowed) throw new GameError("face_cam_not_allowed", 403, "Face cams are for players seated at private tables.");
    return iceServers();
  });
}
