/** An in-memory TableStore with the same rules as the database functions: for tests. */
import { GameError } from "@/lib/game/errors";
import type { CasinoTableInfo, ChipMove, LoadedCasinoTable, TableStore } from "./table-service";

export class MemoryTableStore implements TableStore {
  balances = new Map<string, number>();
  ledger: ChipMove[] = [];
  tables = new Map<string, { table: CasinoTableInfo; seats: { seat_no: number; user_id: string }[]; version: number; state: unknown; deadline: string | null; view: unknown }>();

  addTable(table: CasinoTableInfo) {
    this.tables.set(table.id, { table, seats: [], version: 0, state: null, deadline: null, view: null });
  }
  sit(tableId: string, seat: number, userId: string) {
    this.tables.get(tableId)!.seats.push({ seat_no: seat, user_id: userId });
  }

  async load(tableId: string): Promise<LoadedCasinoTable | null> {
    const t = this.tables.get(tableId);
    if (!t) return null;
    return structuredClone({ table: t.table, seats: t.seats, version: t.version, state: t.state as LoadedCasinoTable["state"], deadline: t.deadline });
  }

  async save(tableId: string, expectedVersion: number, state: unknown, view: unknown, deadline: string | null, moves: ChipMove[]) {
    const t = this.tables.get(tableId)!;
    if (t.version !== expectedVersion) throw new GameError("stale", 409, "The game has moved on. Refreshing.");
    // All or nothing, like the database transaction.
    const after = new Map(this.balances);
    for (const m of moves) {
      const b = (after.get(m.userId) ?? 0) + m.amount;
      if (b < 0) throw new GameError("insufficient_chips", 409, "You do not have enough chips for that bet.");
      after.set(m.userId, b);
    }
    this.balances = after;
    this.ledger.push(...moves);
    Object.assign(t, { state: structuredClone(state), view: structuredClone(view), deadline, version: t.version + 1 });
    return t.version;
  }
}
