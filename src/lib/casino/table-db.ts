import "server-only";
import { serverRpc } from "./db";
import type { LoadedCasinoTable, TableStore } from "./table-service";

/** The live TableStore: casino_table_load/save, called with the game server key. */
export const tableDatabaseStore: TableStore = {
  load: (tableId) => serverRpc<LoadedCasinoTable | null>("casino_table_load", { p_table_id: tableId }),
  save: (tableId, expectedVersion, state, view, deadline, moves) =>
    serverRpc<number>("casino_table_save", {
      p_table_id: tableId,
      p_expected_version: expectedVersion,
      p_state: state,
      p_view: view,
      p_deadline: deadline,
      p_moves: moves.map((m) => ({ user_id: m.userId, amount: m.amount, kind: m.kind })),
    }),
};
