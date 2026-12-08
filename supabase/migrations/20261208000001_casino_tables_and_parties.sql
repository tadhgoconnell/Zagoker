-- Shared blackjack and roulette tables, and parties. Safe to run more than once.
--
-- Casino tables
--   * House tables that always exist; players sit down and play together.
--     Bets come straight from, and winnings go straight back to, the
--     player's balance (apply_chip_delta, kinds casino_bet/casino_payout):
--     there is no buy-in and nothing sits on the table.
--   * The game server runs the rules (with the game server key); browsers
--     read the public view (no shoe, no hole card) and follow it live.
--   * A seat whose player has not been seen for 90 seconds is free again.
--
-- Parties
--   * A player invites someone at the same table (poker or casino). The
--     leader's table is shown to members, who can follow with one tap.
--   * Up to 6 members. Leaving passes the lead on; a party of one ends.

-- ---------------------------------------------------------------------------
-- Casino tables
-- ---------------------------------------------------------------------------
create table if not exists public.casino_tables (
  id       text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  game     text not null check (game in ('blackjack', 'roulette')),
  name     text not null,
  min_bet  integer not null check (min_bet >= 1),
  max_bet  integer not null check (max_bet >= min_bet and max_bet <= 5000),
  seats    integer not null check (seats between 1 and 8),
  sort     integer not null default 0
);

insert into public.casino_tables (id, game, name, min_bet, max_bet, seats, sort) values
  ('blackjack-1', 'blackjack', 'Table 1', 10, 500, 4, 1),
  ('blackjack-2', 'blackjack', 'Table 2', 10, 500, 4, 2),
  ('blackjack-high', 'blackjack', 'High limit', 100, 5000, 4, 3),
  ('roulette-1', 'roulette', 'Table 1', 10, 1000, 8, 1),
  ('roulette-high', 'roulette', 'High limit', 100, 5000, 8, 2)
on conflict (id) do nothing;

create table if not exists public.casino_table_seats (
  table_id     text not null references public.casino_tables (id) on delete cascade,
  seat_no      integer not null check (seat_no between 0 and 7),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  primary key (table_id, seat_no),
  -- One casino seat at a time.
  unique (user_id)
);

-- What everyone at the table may see, followed live.
create table if not exists public.casino_table_state (
  table_id   text primary key references public.casino_tables (id) on delete cascade,
  version    integer not null default 0,
  view       jsonb,
  deadline   timestamptz,
  updated_at timestamptz not null default now()
);
insert into public.casino_table_state (table_id)
  select id from public.casino_tables
on conflict (table_id) do nothing;

-- The full state (the shoe): server only.
create table if not exists private.casino_table_secret (
  table_id text primary key references public.casino_tables (id) on delete cascade,
  state    jsonb
);

alter table public.casino_tables enable row level security;
alter table public.casino_table_seats enable row level security;
alter table public.casino_table_state enable row level security;
alter table private.casino_table_secret enable row level security;
revoke all on public.casino_tables from anon;
revoke all on public.casino_table_seats from anon;
revoke all on public.casino_table_state from anon;
revoke all on public.casino_tables from authenticated;
revoke all on public.casino_table_seats from authenticated;
revoke all on public.casino_table_state from authenticated;
revoke all on private.casino_table_secret from public;
revoke all on private.casino_table_secret from anon;
revoke all on private.casino_table_secret from authenticated;
grant select on public.casino_tables to authenticated;
grant select on public.casino_table_seats to authenticated;
grant select on public.casino_table_state to authenticated;

drop policy if exists "Casino tables are readable" on public.casino_tables;
create policy "Casino tables are readable" on public.casino_tables for select to authenticated using (true);
drop policy if exists "Casino seats are readable" on public.casino_table_seats;
create policy "Casino seats are readable" on public.casino_table_seats for select to authenticated using (true);
drop policy if exists "Casino table state is readable" on public.casino_table_state;
create policy "Casino table state is readable" on public.casino_table_state for select to authenticated using (true);

-- Sit down (moving from any other casino seat), in the seat asked for or,
-- with none, the first free one. A seat left unseen for 90 s is free.
create or replace function public.casino_sit(p_table_id text, p_seat integer default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := (select auth.uid());
  v_table public.casino_tables;
  v_seat  integer := p_seat;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  -- Locking the table row makes players sitting down at once take turns.
  select * into v_table from public.casino_tables where id = p_table_id for update;
  if not found then
    raise exception 'table_not_found';
  end if;
  delete from public.casino_table_seats
   where table_id = p_table_id and last_seen_at < now() - interval '90 seconds';
  if v_seat is null then
    select seat_no into v_seat from public.casino_table_seats where table_id = p_table_id and user_id = v_user;
  end if;
  if v_seat is null then
    select g into v_seat
      from generate_series(0, v_table.seats - 1) g
     where not exists (select 1 from public.casino_table_seats s where s.table_id = p_table_id and s.seat_no = g)
     order by g
     limit 1;
    if v_seat is null then
      raise exception 'table_full';
    end if;
  elsif v_seat < 0 or v_seat >= v_table.seats then
    raise exception 'invalid_seat';
  end if;
  if exists (select 1 from public.casino_table_seats where table_id = p_table_id and seat_no = v_seat and user_id <> v_user) then
    raise exception 'seat_taken';
  end if;
  delete from public.casino_table_seats where user_id = v_user;
  insert into public.casino_table_seats (table_id, seat_no, user_id) values (p_table_id, v_seat, v_user);
  return v_seat;
end;
$$;

-- Stand up. Bets already placed this round still play out.
create or replace function public.casino_stand(p_table_id text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.casino_table_seats where table_id = p_table_id and user_id = (select auth.uid());
$$;

-- The table screen checks in while it is open, keeping the seat.
create or replace function public.casino_touch(p_table_id text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.casino_table_seats set last_seen_at = now()
   where table_id = p_table_id and user_id = (select auth.uid())
     and last_seen_at < now() - interval '15 seconds';
$$;

-- Game server: the table, the players seated now, and the full state.
create or replace function public.casino_table_load(p_key text, p_table_id text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_server_key(p_key);
  return (
    select jsonb_build_object(
      'table', to_jsonb(t),
      'seats', coalesce((
        select jsonb_agg(jsonb_build_object('seat_no', s.seat_no, 'user_id', s.user_id) order by s.seat_no)
          from public.casino_table_seats s
         where s.table_id = t.id and s.last_seen_at >= now() - interval '90 seconds'), '[]'::jsonb),
      'version', st.version,
      'deadline', st.deadline,
      'state', (select x.state from private.casino_table_secret x where x.table_id = t.id)
    )
    from public.casino_tables t
    join public.casino_table_state st on st.table_id = t.id
   where t.id = p_table_id
  );
end;
$$;

-- Game server: saves the round if nobody else has (version), and moves the
-- chips in the same transaction (a player short of chips fails it all).
create or replace function public.casino_table_save(
  p_key              text,
  p_table_id         text,
  p_expected_version integer,
  p_state            jsonb,
  p_view             jsonb,
  p_deadline         timestamptz,
  p_moves            jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_version integer;
  v_move    jsonb;
begin
  perform private.assert_server_key(p_key);
  select version into v_version from public.casino_table_state where table_id = p_table_id for update;
  if not found then
    raise exception 'table_not_found';
  end if;
  if v_version <> p_expected_version then
    raise exception 'stale_version';
  end if;
  for v_move in select * from jsonb_array_elements(coalesce(p_moves, '[]'::jsonb)) loop
    -- A bet takes at most one table limit (5,000); a payout is at most a
    -- straight-up roulette win on the limit, or four doubled blackjack hands.
    if not (
      ((v_move ->> 'kind') = 'casino_bet' and (v_move ->> 'amount')::bigint between -5000 and -1)
      or ((v_move ->> 'kind') = 'casino_payout' and (v_move ->> 'amount')::bigint between 1 and 180000)
    ) then
      raise exception 'invalid_move';
    end if;
    perform public.apply_chip_delta((v_move ->> 'user_id')::uuid, (v_move ->> 'amount')::bigint, v_move ->> 'kind', null);
  end loop;
  insert into private.casino_table_secret (table_id, state) values (p_table_id, p_state)
  on conflict (table_id) do update set state = excluded.state;
  update public.casino_table_state
     set version = version + 1, view = p_view, deadline = p_deadline, updated_at = now()
   where table_id = p_table_id;
  return v_version + 1;
end;
$$;

revoke all on function public.casino_sit(text, integer) from public;
revoke all on function public.casino_sit(text, integer) from anon;
revoke all on function public.casino_stand(text) from public;
revoke all on function public.casino_stand(text) from anon;
revoke all on function public.casino_touch(text) from public;
revoke all on function public.casino_touch(text) from anon;
revoke all on function public.casino_table_load(text, text) from public;
revoke all on function public.casino_table_save(text, text, integer, jsonb, jsonb, timestamptz, jsonb) from public;
grant execute on function public.casino_sit(text, integer) to authenticated;
grant execute on function public.casino_stand(text) to authenticated;
grant execute on function public.casino_touch(text) to authenticated;
-- Like the game_* functions: callable by the API roles, useless without the key.
grant execute on function public.casino_table_load(text, text) to anon;
grant execute on function public.casino_table_load(text, text) to authenticated;
grant execute on function public.casino_table_save(text, text, integer, jsonb, jsonb, timestamptz, jsonb) to anon;
grant execute on function public.casino_table_save(text, text, integer, jsonb, jsonb, timestamptz, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Parties
-- ---------------------------------------------------------------------------
create table if not exists public.parties (
  id             uuid primary key default gen_random_uuid(),
  leader_id      uuid not null references public.profiles (id) on delete cascade,
  -- Where the leader is: a poker table (with its room code when private) or a casino table.
  location_kind  text check (location_kind in ('poker', 'casino')),
  location_id    text,
  location_code  text,
  location_label text,
  location_at    timestamptz,
  created_at     timestamptz not null default now()
);

create table if not exists public.party_members (
  user_id   uuid primary key references public.profiles (id) on delete cascade,
  party_id  uuid not null references public.parties (id) on delete cascade,
  joined_at timestamptz not null default now()
);
create index if not exists party_members_party_idx on public.party_members (party_id);

create table if not exists public.party_invites (
  id         uuid primary key default gen_random_uuid(),
  party_id   uuid not null references public.parties (id) on delete cascade,
  from_user  uuid not null references public.profiles (id) on delete cascade,
  to_user    uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (party_id, to_user)
);

alter table public.parties enable row level security;
alter table public.party_members enable row level security;
alter table public.party_invites enable row level security;
revoke all on public.parties from anon;
revoke all on public.party_members from anon;
revoke all on public.party_invites from anon;
revoke all on public.parties from authenticated;
revoke all on public.party_members from authenticated;
revoke all on public.party_invites from authenticated;
grant select on public.parties to authenticated;
grant select on public.party_members to authenticated;
grant select on public.party_invites to authenticated;

-- The caller's party, if any.
create or replace function public.my_party_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select party_id from public.party_members where user_id = (select auth.uid());
$$;
revoke all on function public.my_party_id() from public;
revoke all on function public.my_party_id() from anon;
grant execute on function public.my_party_id() to authenticated;

drop policy if exists "Members see their party" on public.parties;
create policy "Members see their party" on public.parties
  for select to authenticated using (id = (select public.my_party_id()));
drop policy if exists "Members see each other" on public.party_members;
create policy "Members see each other" on public.party_members
  for select to authenticated using (party_id = (select public.my_party_id()));
drop policy if exists "Invites are seen by their two players" on public.party_invites;
create policy "Invites are seen by their two players" on public.party_invites
  for select to authenticated using (to_user = (select auth.uid()) or from_user = (select auth.uid()));

-- Are these two players at the same table right now (poker or casino)?
create or replace function private.at_same_table(p_a uuid, p_b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.table_seats a join public.table_seats b on b.table_id = a.table_id
     where a.user_id = p_a and b.user_id = p_b
  ) or exists (
    select 1 from public.casino_table_seats a join public.casino_table_seats b on b.table_id = a.table_id
     where a.user_id = p_a and b.user_id = p_b
       and a.last_seen_at >= now() - interval '90 seconds' and b.last_seen_at >= now() - interval '90 seconds'
  );
$$;

-- Leave the party; the lead passes to the longest-standing member, and a
-- party of one ends.
create or replace function public.party_leave()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := (select auth.uid());
  v_party uuid;
  v_next  uuid;
begin
  select party_id into v_party from public.party_members where user_id = v_user;
  if v_party is null then
    return;
  end if;
  delete from public.party_members where user_id = v_user;
  if (select count(*) from public.party_members where party_id = v_party) < 2 then
    delete from public.parties where id = v_party; -- members and invites go with it
    return;
  end if;
  select user_id into v_next from public.party_members where party_id = v_party order by joined_at, user_id limit 1;
  update public.parties set leader_id = v_next where id = v_party and leader_id = v_user;
end;
$$;

-- The leader invites someone at the same table. Starts a party if needed.
create or replace function public.party_invite(p_to uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_party  uuid;
  v_invite uuid;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_to is null or p_to = v_user or not exists (select 1 from public.profiles where id = p_to) then
    raise exception 'invalid_invite';
  end if;
  if not private.at_same_table(v_user, p_to) then
    raise exception 'not_at_same_table';
  end if;
  select party_id into v_party from public.party_members where user_id = v_user;
  if v_party is null then
    insert into public.parties (leader_id) values (v_user) returning id into v_party;
    insert into public.party_members (user_id, party_id) values (v_user, v_party);
  elsif not exists (select 1 from public.parties where id = v_party and leader_id = v_user) then
    raise exception 'not_party_leader';
  end if;
  if exists (select 1 from public.party_members where party_id = v_party and user_id = p_to) then
    raise exception 'already_in_party';
  end if;
  if (select count(*) from public.party_members where party_id = v_party) >= 6 then
    raise exception 'party_full';
  end if;
  insert into public.party_invites (party_id, from_user, to_user) values (v_party, v_user, p_to)
  on conflict (party_id, to_user) do update set created_at = now()
  returning id into v_invite;
  return v_invite;
end;
$$;

-- Accept an invitation (leaving any other party first).
create or replace function public.party_accept(p_invite uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user   uuid := (select auth.uid());
  v_invite public.party_invites;
begin
  select * into v_invite from public.party_invites where id = p_invite and to_user = v_user;
  if not found then
    raise exception 'invite_not_found';
  end if;
  if exists (select 1 from public.party_members where user_id = v_user and party_id <> v_invite.party_id) then
    perform public.party_leave();
  end if;
  if (select count(*) from public.party_members where party_id = v_invite.party_id) >= 6 then
    raise exception 'party_full';
  end if;
  insert into public.party_members (user_id, party_id) values (v_user, v_invite.party_id)
  on conflict (user_id) do nothing;
  delete from public.party_invites where id = p_invite;
  return v_invite.party_id;
end;
$$;

create or replace function public.party_decline(p_invite uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.party_invites where id = p_invite and to_user = (select auth.uid());
$$;

-- The leader's table screen reports which table they are at. The database
-- checks they really are seated there and fills in the name (and, for a
-- private poker table, the room code members need to join). Members are
-- then offered to follow.
create or replace function public.party_set_location(p_kind text, p_id text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := (select auth.uid());
  v_code  text;
  v_label text;
begin
  if not exists (select 1 from public.parties where leader_id = v_user) then
    return;
  end if;
  if p_kind = 'casino' then
    select initcap(t.game) || ' · ' || t.name into v_label
      from public.casino_table_seats s join public.casino_tables t on t.id = s.table_id
     where s.user_id = v_user and s.table_id = p_id;
  elsif p_kind = 'poker' and p_id ~ '^[0-9a-f-]{36}$' then
    select 'Poker · ' || t.name, case when t.is_private then t.room_code end into v_label, v_code
      from public.table_seats s join public.poker_tables t on t.id = s.table_id
     where s.user_id = v_user and s.table_id = p_id::uuid and t.status = 'open';
  end if;
  if v_label is null then
    return; -- not seated there: nothing to follow
  end if;
  update public.parties
     set location_kind = p_kind, location_id = p_id, location_code = v_code,
         location_label = v_label, location_at = now()
   where leader_id = v_user
     and (location_kind is distinct from p_kind or location_id is distinct from p_id);
end;
$$;

revoke all on function private.at_same_table(uuid, uuid) from public;
revoke all on function private.at_same_table(uuid, uuid) from anon;
revoke all on function private.at_same_table(uuid, uuid) from authenticated;
revoke all on function public.party_leave() from public;
revoke all on function public.party_leave() from anon;
revoke all on function public.party_invite(uuid) from public;
revoke all on function public.party_invite(uuid) from anon;
revoke all on function public.party_accept(uuid) from public;
revoke all on function public.party_accept(uuid) from anon;
revoke all on function public.party_decline(uuid) from public;
revoke all on function public.party_decline(uuid) from anon;
revoke all on function public.party_set_location(text, text) from public;
revoke all on function public.party_set_location(text, text) from anon;
grant execute on function public.party_leave() to authenticated;
grant execute on function public.party_invite(uuid) to authenticated;
grant execute on function public.party_accept(uuid) to authenticated;
grant execute on function public.party_decline(uuid) to authenticated;
grant execute on function public.party_set_location(text, text) to authenticated;

-- Live updates for casino tables and parties (Row Level Security still applies).
-- (A throwaway function rather than a DO block, which the SQL editor rejects.)
create or replace function private.casino_party_realtime()
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_name text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach v_name in array array['casino_table_state', 'casino_table_seats', 'parties', 'party_members', 'party_invites'] loop
      if not exists (
        select 1 from pg_publication_tables
         where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = v_name
      ) then
        execute format('alter publication supabase_realtime add table public.%I', v_name);
      end if;
    end loop;
  end if;
end;
$$;
select private.casino_party_realtime();
drop function private.casino_party_realtime();
