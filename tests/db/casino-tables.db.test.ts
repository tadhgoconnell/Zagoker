/**
 * Integration tests for shared blackjack/roulette tables and parties, run
 * against a disposable local Postgres. The table rules run through the real
 * service with a store that makes the same calls as the live server.
 *
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres npm run test:db
 *
 * A database named zag_casino is dropped and recreated on every run.
 */
import fs from "node:fs";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seededRandomInt } from "@/lib/poker/__tests__/helpers";
import { tableAct, tableBet, tableTick, type LoadedCasinoTable, type TableStore } from "@/lib/casino/table-service";
import type { TableBjState } from "@/lib/casino/table-blackjack";
import type { TableRouletteState } from "@/lib/casino/table-roulette";

const ADMIN_URL = process.env.TEST_DATABASE_URL;
const KEY = "test-game-server-key";
const root = path.resolve(import.meta.dirname, "../..");

let pool: pg.Pool;
const users: Record<string, string> = {};

async function as<T>(name: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${name ? "authenticated" : "anon"}`);
    await c.query("select set_config('request.jwt.claim.sub', $1, true)", [name ? users[name] : ""]);
    const r = await c.query(sql, params);
    await c.query("commit");
    return r.rows as T[];
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

async function one<T = unknown>(sql: string, params: unknown[] = []): Promise<T> {
  const r = await pool.query(sql, params);
  return r.rows[0] ? (Object.values(r.rows[0])[0] as T) : (undefined as T);
}

const sit = (name: string, table: string, seat: number | null = null) =>
  as<{ s: number }>(name, "select casino_sit($1,$2) as s", [table, seat]).then((r) => r[0].s);
const chipsOf = async (name: string) => Number(await one("select chips from profiles where id=$1", [users[name]]));
const ledgerDrift = () =>
  one<number>(`select count(*)::int from profiles p
    where chips <> (select coalesce(sum(amount),0) from chip_transactions c where c.user_id = p.id)`);

/** The same calls the live server makes (src/lib/casino/table-db.ts), over pg. */
const store: TableStore = {
  load: async (id) => (await as<{ r: LoadedCasinoTable | null }>(null, "select casino_table_load($1,$2) as r", [KEY, id]))[0].r,
  save: async (id, version, state, view, deadline, moves) =>
    (
      await as<{ r: number }>(null, "select casino_table_save($1,$2,$3,$4,$5,$6,$7) as r", [
        KEY, id, version, JSON.stringify(state), JSON.stringify(view), deadline,
        JSON.stringify(moves.map((m) => ({ user_id: m.userId, amount: m.amount, kind: m.kind }))),
      ])
    )[0].r,
};

describe.skipIf(!ADMIN_URL)("casino tables and parties (database)", () => {
  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query("drop database if exists zag_casino with (force)");
    await admin.query("create database zag_casino");
    await admin.end();
    const url = new URL(ADMIN_URL!);
    url.pathname = "/zag_casino";
    pool = new pg.Pool({ connectionString: url.toString(), max: 8, options: "-c search_path=public,extensions" });
    const run = (file: string) => pool.query(fs.readFileSync(path.join(root, "supabase", file), "utf8"));
    await run("tests/00_supabase_stub.sql");
    for (const f of fs.readdirSync(path.join(root, "supabase/migrations")).sort()) await run(`migrations/${f}`);
    // Safe to run twice.
    await run("migrations/20261208000001_casino_tables_and_parties.sql");
    await pool.query("insert into private.server_keys (key_hash, label) values (sha256(convert_to($1,'UTF8')), 'test')", [KEY]);
    for (const name of ["alice", "bob", "carol", "dave", "erin", "fred", "gina", "hal"]) {
      users[name] = await one("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [
        `${name}@test.dev`,
        JSON.stringify({ username: name }),
      ]);
    }
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  async function reset() {
    await pool.query("delete from casino_table_seats");
    await pool.query("delete from parties");
    await pool.query("delete from poker_tables");
    await pool.query("update casino_table_state set version = 0, view = null, deadline = null");
    await pool.query("update private.casino_table_secret set state = null");
    await pool.query("delete from chip_transactions where kind <> 'signup_bonus'");
    await pool.query("update profiles set chips = 10000");
  }

  describe("seats", () => {
    it("takes the first free seat, refuses taken seats and full tables, and moves players between tables", async () => {
      await reset();
      expect(await sit("alice", "blackjack-1")).toBe(0);
      expect(await sit("bob", "blackjack-1")).toBe(1);
      await expect(sit("carol", "blackjack-1", 0)).rejects.toThrow(/seat_taken/);
      await expect(sit("carol", "blackjack-1", 4)).rejects.toThrow(/invalid_seat/);
      await expect(sit("carol", "nope")).rejects.toThrow(/table_not_found/);
      expect(await sit("carol", "blackjack-1", 3)).toBe(3);
      expect(await sit("dave", "blackjack-1")).toBe(2);
      await expect(sit("erin", "blackjack-1")).rejects.toThrow(/table_full/);
      // Sitting again keeps the seat; sitting elsewhere frees it.
      expect(await sit("alice", "blackjack-1")).toBe(0);
      expect(await sit("alice", "roulette-1")).toBe(0);
      expect(await sit("erin", "blackjack-1")).toBe(0);
      await as("bob", "select casino_stand('blackjack-1')");
      expect(await one("select count(*)::int from casino_table_seats where table_id='blackjack-1'")).toBe(3);
    });

    it("frees a seat whose player has not been seen for 90 seconds", async () => {
      await reset();
      await sit("alice", "blackjack-2", 0);
      await pool.query("update casino_table_seats set last_seen_at = now() - interval '2 minutes'");
      expect((await store.load("blackjack-2"))!.seats).toEqual([]);
      expect(await sit("bob", "blackjack-2", 0)).toBe(0);
      // Checking in keeps a seat.
      await pool.query("update casino_table_seats set last_seen_at = now() - interval '80 seconds'");
      await as("bob", "select casino_touch('blackjack-2')");
      expect(await one<boolean>("select last_seen_at > now() - interval '5 seconds' from casino_table_seats")).toBe(true);
    });

    it("keeps the shoe and server functions away from players", async () => {
      await reset();
      await expect(as("alice", "select * from private.casino_table_secret")).rejects.toThrow(/permission denied/);
      await expect(as("alice", "select casino_table_load('guess','blackjack-1')")).rejects.toThrow(/forbidden/);
      await expect(
        as("alice", "select casino_table_save('guess','blackjack-1',0,'{}','{}',null,'[]')"),
      ).rejects.toThrow(/forbidden/);
      await expect(as("alice", "insert into casino_table_seats (table_id, seat_no, user_id) values ('blackjack-1', 0, $1)", [users.alice])).rejects.toThrow(/permission denied/);
      expect((await as("alice", "select count(*)::int as n from casino_tables"))[0]).toEqual({ n: 5 });
      expect(await as(null, "select * from casino_table_state").catch((e) => String(e))).toMatch(/permission denied/);
    });
  });

  describe("saving rounds", () => {
    it("refuses a stale version, odd chip moves, and a bet the player cannot cover (changing nothing)", async () => {
      await reset();
      const save = (version: number, moves: object[]) =>
        as(null, "select casino_table_save($1,'roulette-1',$2,'{}','{}',null,$3)", [KEY, version, JSON.stringify(moves)]);
      await expect(save(1, [])).rejects.toThrow(/stale_version/);
      await expect(save(0, [{ user_id: users.alice, amount: 50, kind: "casino_bet" }])).rejects.toThrow(/invalid_move/);
      await expect(save(0, [{ user_id: users.alice, amount: -6000, kind: "casino_bet" }])).rejects.toThrow(/invalid_move/);
      await expect(save(0, [{ user_id: users.alice, amount: 200_000, kind: "casino_payout" }])).rejects.toThrow(/invalid_move/);
      await expect(save(0, [{ user_id: users.alice, amount: 100, kind: "adjustment" }])).rejects.toThrow(/invalid_move/);
      await pool.query("update profiles set chips = 40 where id=$1", [users.bob]);
      await expect(
        save(0, [
          { user_id: users.alice, amount: -50, kind: "casino_bet" },
          { user_id: users.bob, amount: -50, kind: "casino_bet" },
        ]),
      ).rejects.toThrow(/insufficient chips/);
      expect(await chipsOf("alice")).toBe(10000);
      expect(await one("select version from casino_table_state where table_id='roulette-1'")).toBe(0);
      expect(await save(0, [{ user_id: users.alice, amount: -50, kind: "casino_bet" }])).toEqual([{ casino_table_save: 1 }]);
      expect(await chipsOf("alice")).toBe(9950);
    });

    it("hundreds of shared blackjack rounds and spins: every chip is accounted for", async () => {
      await reset();
      const players = ["alice", "bob", "carol", "dave"];
      for (const p of players) await sit(p, "blackjack-1");
      for (const p of players) await sit(p, "roulette-1").then(() => undefined).catch(() => undefined);
      // Bob, Carol and Dave went to roulette; seat Alice back at blackjack with Erin and Fred.
      for (const p of ["alice", "erin", "fred"]) await sit(p, "blackjack-1");
      const random = seededRandomInt(7);
      let clock = Date.parse("2026-12-08T12:00:00Z");
      const later = () => (clock += 60_000);
      let roulettePaid = 0;

      for (let round = 0; round < 60; round++) {
        // Blackjack: everyone bets, then plays random moves until the round is over.
        for (const p of ["alice", "erin", "fred"]) await tableBet(store, "blackjack-1", users[p], { amount: 10 + random(50) * 10 }, clock);
        let data = (await store.load("blackjack-1"))!;
        await tableTick(store, "blackjack-1", data.version, random, later());
        for (let guard = 0; guard < 40; guard++) {
          data = (await store.load("blackjack-1"))!;
          const s = data.state as TableBjState;
          if (s.phase !== "playing") break;
          const who = s.seats[s.turn!.seat].userId;
          const options = (["hit", "stand", "double", "split"] as const).filter((a) => a === "hit" || a === "stand" || random(3) === 0);
          await tableAct(store, "blackjack-1", who, { action: options[random(options.length)], version: data.version }, clock).catch(
            (e: { code?: string }) => {
              if (e.code !== "not_allowed") throw e;
            },
          );
        }
        data = (await store.load("blackjack-1"))!;
        expect((data.state as TableBjState).phase).toBe("result");
        await tableTick(store, "blackjack-1", data.version, random, later());

        // Roulette: three players spread chips, one spin settles them all.
        for (const p of ["bob", "carol", "dave"]) {
          await tableBet(store, "roulette-1", users[p], { bets: [{ type: "red", amount: 10 }, { type: "number", n: random(37), amount: 10 }] }, clock);
        }
        let r = (await store.load("roulette-1"))!;
        await tableTick(store, "roulette-1", r.version, random, later());
        r = (await store.load("roulette-1"))!;
        roulettePaid += Object.values((r.state as TableRouletteState).results).reduce((a, x) => a + x.payout, 0);
        await tableTick(store, "roulette-1", r.version, random, later());
      }
      expect(roulettePaid).toBeGreaterThan(0);
      expect(await ledgerDrift()).toBe(0);
      const kinds = await one<string>("select string_agg(distinct kind, ',' order by kind) from chip_transactions where kind like 'casino%'");
      expect(kinds).toBe("casino_bet,casino_payout");
      // The shoe never reaches the public view.
      expect(await one("select count(*)::int from casino_table_state where view ? 'shoe'")).toBe(0);
    }, 120_000);
  });

  describe("parties", () => {
    const invite = (from: string, to: string) =>
      as<{ id: string }>(from, "select party_invite($1) as id", [users[to]]).then((r) => r[0].id);
    const accept = (name: string, id: string) => as(name, "select party_accept($1)", [id]);
    const partyOf = (name: string) => one<string | undefined>("select party_id from party_members where user_id=$1", [users[name]]);

    it("invites only someone at the same table; accepting joins the party", async () => {
      await reset();
      await sit("alice", "roulette-1");
      await sit("bob", "blackjack-1");
      await expect(invite("alice", "bob")).rejects.toThrow(/not_at_same_table/);
      await expect(invite("alice", "alice")).rejects.toThrow(/invalid_invite/);
      await sit("bob", "roulette-1");
      const id = await invite("alice", "bob");
      // Only the two players see the invitation.
      expect(await as("bob", "select id from party_invites")).toHaveLength(1);
      expect(await as("carol", "select id from party_invites")).toHaveLength(0);
      await expect(accept("carol", id)).rejects.toThrow(/invite_not_found/);
      await accept("bob", id);
      expect(await partyOf("bob")).toBe(await partyOf("alice"));
      expect(await as("bob", "select user_id from party_members")).toHaveLength(2);
      expect(await as("carol", "select user_id from party_members")).toHaveLength(0);
      expect(await as("carol", "select id from parties")).toHaveLength(0);
      // Only the leader invites.
      await sit("carol", "roulette-1");
      await expect(invite("bob", "carol")).rejects.toThrow(/not_party_leader/);
      await expect(invite("alice", "bob")).rejects.toThrow(/already_in_party/);
    });

    it("shows members where the leader sits, checked by the database", async () => {
      await reset();
      await sit("alice", "roulette-1");
      await sit("bob", "roulette-1");
      await accept("bob", await invite("alice", "bob"));
      await as("alice", "select party_set_location('casino', 'blackjack-high')"); // not seated there: ignored
      expect(await as("bob", "select location_kind, location_id from parties")).toEqual([{ location_kind: null, location_id: null }]);
      await sit("alice", "blackjack-high");
      await as("alice", "select party_set_location('casino', 'blackjack-high')");
      expect(await as("bob", "select location_kind, location_id, location_label from parties")).toEqual([
        { location_kind: "casino", location_id: "blackjack-high", location_label: "Blackjack · High limit" },
      ]);
      // A member's report changes nothing.
      await as("bob", "select party_set_location('casino', 'roulette-1')");
      expect(await one("select location_id from parties")).toBe("blackjack-high");
      // A private poker table: members get the room code to join with.
      const [t] = await as<{ id: string; room_code: string }>("alice", "select * from create_table('Secret game',6,50,100,2000,true)");
      await as("alice", "select join_table($1,null,null)", [t.id]);
      await as("alice", "select party_set_location('poker', $1)", [t.id]);
      expect(await as("bob", "select location_kind, location_code, location_label from parties")).toEqual([
        { location_kind: "poker", location_code: t.room_code, location_label: "Poker · Secret game" },
      ]);
    });

    it("passes the lead on, ends a party of one, and holds at most 6", async () => {
      await reset();
      const names = ["alice", "bob", "carol", "dave", "erin", "fred", "gina"];
      // Gina is at a different table from the rest... until she is not.
      for (const n of names) await sit(n, n === "gina" ? "roulette-1" : "roulette-high");
      for (const n of names.slice(1, 6)) await accept(n, await invite("alice", n));
      expect(await one("select count(*)::int from party_members")).toBe(6);
      await sit("gina", "roulette-high");
      await expect(invite("alice", "gina")).rejects.toThrow(/party_full/);
      // The leader leaves: the longest-standing member leads.
      await as("alice", "select party_leave()");
      expect(await one("select leader_id from parties")).toBe(users.bob);
      for (const n of ["carol", "dave", "erin"]) await as(n, "select party_leave()");
      expect(await one("select count(*)::int from party_members")).toBe(2);
      await as("fred", "select party_leave()");
      expect(await one("select count(*)::int from parties")).toBe(0);
      expect(await one("select count(*)::int from party_members")).toBe(0);
    });

    it("accepting another party's invitation leaves the old party", async () => {
      await reset();
      for (const n of ["alice", "bob", "carol"]) await sit(n, "roulette-1");
      await accept("bob", await invite("alice", "bob"));
      await sit("dave", "roulette-1");
      // Carol starts her own party with Dave, then invites Bob.
      await accept("dave", await invite("carol", "dave"));
      await accept("bob", await invite("carol", "bob"));
      expect(await partyOf("bob")).toBe(await partyOf("carol"));
      // Alice was left alone, so her party ended.
      expect(await partyOf("alice")).toBeUndefined();
      expect(await one("select count(*)::int from parties")).toBe(1);
    });
  });
});
