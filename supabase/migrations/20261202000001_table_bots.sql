-- Bots at live tables. Safe to run more than once.
--
--   * A seat belongs either to a player (user_id) or to a bot (bot_id, with
--     its difficulty, personality and name). Bots are added by the table's
--     host only, at difficulty 7 to 10 (so they are hard to farm).
--   * Bots are house funded: a bot sits down with the table's buy-in, made
--     for it, and whatever it has when it leaves (or the table closes) is
--     simply removed. Players' balances only ever change through
--     apply_chip_delta as before; bots have no balance, no ledger and no
--     statistics, and never appear on the leaderboard.
--   * The game server plays the bots' turns, seeing only the bot's own cards.

alter table public.table_seats alter column user_id drop not null;
alter table public.table_seats add column if not exists bot_id uuid unique;
alter table public.table_seats add column if not exists bot_level smallint;
alter table public.table_seats add column if not exists bot_style text;
alter table public.table_seats add column if not exists bot_name text;

alter table public.table_seats drop constraint if exists table_seats_player_or_bot;
alter table public.table_seats add constraint table_seats_player_or_bot check (
  (user_id is not null and bot_id is null and bot_level is null and bot_style is null and bot_name is null)
  or (user_id is null and bot_id is not null and bot_level between 7 and 10
      and bot_style in ('shark', 'maniac', 'rock', 'station', 'trapper', 'bluffer', 'gambler', 'grinder')
      and bot_name is not null)
);

-- Cash-out: players are paid; a bot's chips go back to the house.
create or replace function private.settle_seats(p_table_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_seat record;
begin
  for v_seat in
    select * from public.table_seats
     where table_id = p_table_id and (status = 'leaving' or stack = 0)
     for update
  loop
    if v_seat.stack > 0 and v_seat.user_id is not null then
      perform public.apply_chip_delta(v_seat.user_id, v_seat.stack, 'table_cash_out', p_table_id);
    end if;
    delete from public.table_seats
     where table_id = p_table_id and seat_no = v_seat.seat_no;
  end loop;
end;
$$;

-- As before, with seats matched by player or bot id. Statistics are only
-- kept for players (bots have no row in player_stats).
create or replace function private.finish_hand(p_hand_id uuid, p_state jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hand  private.hands;
  v_start bigint;
  v_end   bigint;
begin
  select * into v_hand from private.hands where id = p_hand_id for update;

  select coalesce(sum(value::bigint), 0) into v_start
    from jsonb_each_text(v_hand.starting_stacks);
  select coalesce(sum((p ->> 'stack')::bigint), 0) into v_end
    from jsonb_array_elements(p_state -> 'players') p;

  if v_start <> v_end or exists (
    select 1 from jsonb_array_elements(p_state -> 'players') p
     where (p ->> 'stack')::bigint < 0
  ) then
    raise exception 'chip_conservation_violated: started with %, ended with %', v_start, v_end;
  end if;

  update public.table_seats s
     set stack = (p ->> 'stack')::bigint
    from jsonb_array_elements(p_state -> 'players') p
   where s.table_id = v_hand.table_id
     and s.seat_no = (p ->> 'seat')::integer
     and coalesce(s.user_id, s.bot_id) = (p ->> 'id')::uuid;

  update public.player_stats ps
     set hands_played = ps.hands_played + 1,
         hands_won    = ps.hands_won
                        + case when coalesce((p_state #>> array['result', 'winnings', p ->> 'seat'])::bigint, 0) > 0 then 1 else 0 end,
         total_won    = ps.total_won
                        + greatest(coalesce((p_state #>> array['result', 'net', p ->> 'seat'])::bigint, 0), 0),
         biggest_pot  = greatest(ps.biggest_pot,
                                 coalesce((p_state #>> array['result', 'winnings', p ->> 'seat'])::bigint, 0))
    from jsonb_array_elements(p_state -> 'players') p
   where ps.user_id = (p ->> 'id')::uuid;

  update private.hands
     set status = 'complete', state = p_state, updated_at = now()
   where id = p_hand_id;

  insert into public.hand_history (hand_id, table_id, hand_number, board, players, result)
  values (
    p_hand_id, v_hand.table_id, v_hand.hand_number,
    p_state -> 'board',
    (select jsonb_agg(jsonb_build_object('seat', p -> 'seat', 'id', p -> 'id') order by (p ->> 'seat')::integer)
       from jsonb_array_elements(p_state -> 'players') p),
    p_state -> 'result'
  );

  perform private.settle_seats(v_hand.table_id);
end;
$$;

-- As before, with seats matched by player or bot id.
create or replace function public.game_start_hand(
  p_key                  text,
  p_table_id             uuid,
  p_expected_hand_number integer,
  p_state                jsonb,
  p_view                 jsonb,
  p_deadline             timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_table public.poker_tables;
  v_hand  private.hands;
  v_p     jsonb;
  v_stack bigint;
begin
  perform private.assert_server_key(p_key);

  select * into v_table from public.poker_tables where id = p_table_id for update;
  if not found or v_table.status <> 'open' then
    raise exception 'table_not_found';
  end if;
  if v_table.hand_number <> p_expected_hand_number
     or exists (select 1 from private.hands where table_id = p_table_id and status = 'active') then
    raise exception 'stale_version';
  end if;

  -- The dealt-in players must be exactly who is sitting there, with the
  -- stacks the database holds. The server cannot invent chips.
  for v_p in select * from jsonb_array_elements(p_state -> 'players') loop
    select stack into v_stack
      from public.table_seats
     where table_id = p_table_id
       and seat_no = (v_p ->> 'seat')::integer
       and coalesce(user_id, bot_id) = (v_p ->> 'id')::uuid
       and status = 'active';
    if not found then
      raise exception 'seat_mismatch';
    end if;
    if v_stack <> (p_state #>> array['startingStacks', v_p ->> 'seat'])::bigint then
      raise exception 'stack_mismatch';
    end if;
  end loop;
  if jsonb_array_length(p_state -> 'players') < 2 then
    raise exception 'not_enough_players';
  end if;

  insert into private.hands (table_id, hand_number, state, starting_stacks, version)
  values (p_table_id, v_table.hand_number + 1, p_state, p_state -> 'startingStacks',
          coalesce((p_state ->> 'version')::integer, 0))
  returning * into v_hand;

  insert into private.hand_cards (hand_id, user_id, seat_no, cards)
  select v_hand.id, (p ->> 'id')::uuid, (p ->> 'seat')::integer, p -> 'holeCards'
    from jsonb_array_elements(p_state -> 'players') p;

  update public.poker_tables
     set hand_number = v_hand.hand_number,
         dealer_seat = (p_state ->> 'dealerSeat')::integer,
         current_hand_id = v_hand.id
   where id = p_table_id;

  insert into public.table_state (table_id, hand_id, hand_number, version, view, turn_deadline, updated_at)
  values (p_table_id, v_hand.id, v_hand.hand_number, v_hand.version, p_view, p_deadline, now())
  on conflict (table_id) do update
     set hand_id = excluded.hand_id, hand_number = excluded.hand_number,
         version = excluded.version, view = excluded.view,
         turn_deadline = excluded.turn_deadline, updated_at = now();

  perform private.log_actions(v_hand, p_state -> 'actions');

  -- Possible when the blinds put every player all-in: the hand is already over.
  if jsonb_typeof(p_state -> 'result') = 'object' then
    perform private.finish_hand(v_hand.id, p_state);
  end if;

  return v_hand.id;
end;
$$;

-- As before, with each seat's player id (user or bot) and the bot details.
create or replace function public.game_load(p_key text, p_table_id uuid)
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
      'now', now(),
      'table', to_jsonb(t),
      'seats', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'seat_no', s.seat_no, 'user_id', s.user_id,
                 'player_id', coalesce(s.user_id, s.bot_id),
                 'bot_level', s.bot_level, 'bot_style', s.bot_style,
                 'stack', s.stack, 'status', s.status) order by s.seat_no)
          from public.table_seats s where s.table_id = t.id), '[]'::jsonb),
      'hand', (
        select jsonb_build_object(
                 'id', h.id, 'hand_number', h.hand_number, 'version', h.version,
                 'state', h.state, 'updated_at', h.updated_at)
          from private.hands h
         where h.table_id = t.id and h.status = 'active'),
      'turn_deadline', (select ts.turn_deadline from public.table_state ts where ts.table_id = t.id),
      'last_hand_ended_at', (
        select h.updated_at from private.hands h
         where h.id = t.current_hand_id and h.status <> 'active')
    )
    from public.poker_tables t
   where t.id = p_table_id
  );
end;
$$;

-- Host only: seat up to p_count bots, each with the table's buy-in from the
-- house, in the lowest free seats. Returns how many sat down.
create or replace function public.add_bots(p_table_id uuid, p_count integer, p_level integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_table public.poker_tables;
  v_added integer := 0;
  v_seat  integer;
  v_style text;
  v_n     integer;
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  select * into v_table from public.poker_tables where id = p_table_id for update;
  if not found or v_table.status <> 'open' then
    raise exception 'table_not_found';
  end if;
  if v_table.owner_id <> (select auth.uid()) then
    raise exception 'not_table_owner' using errcode = '42501';
  end if;
  if p_level is null or p_level < 7 or p_level > 10 or p_count is null or p_count < 1 or p_count > 8 then
    raise exception 'invalid_bots';
  end if;

  for i in 1 .. p_count loop
    select s into v_seat
      from generate_series(0, v_table.max_players - 1) s
     where not exists (select 1 from public.table_seats x where x.table_id = p_table_id and x.seat_no = s)
     order by s
     limit 1;
    exit when v_seat is null;

    -- A personality not yet at the table, if there is one.
    select k into v_style
      from unnest(array['shark', 'maniac', 'rock', 'station', 'trapper', 'bluffer', 'gambler', 'grinder']) k
     order by exists (select 1 from public.table_seats x where x.table_id = p_table_id and x.bot_style = k), random()
     limit 1;
    -- The lowest free "Prefect #n".
    select n into v_n
      from generate_series(1, 9) n
     where not exists (select 1 from public.table_seats x where x.table_id = p_table_id and x.bot_name = 'Prefect #' || n)
     order by n
     limit 1;

    insert into public.table_seats (table_id, seat_no, user_id, stack, status, bot_id, bot_level, bot_style, bot_name)
    values (p_table_id, v_seat, null, v_table.buy_in, 'active', gen_random_uuid(), p_level, v_style, 'Prefect #' || v_n);
    v_added := v_added + 1;
  end loop;

  if v_added = 0 then
    raise exception 'table_full';
  end if;
  return v_added;
end;
$$;

-- Host only: a bot leaves. Between hands at once; during a hand it is folded
-- when its turn comes and leaves when the hand ends.
create or replace function public.remove_bot(p_table_id uuid, p_seat integer)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_table public.poker_tables;
begin
  select * into v_table from public.poker_tables where id = p_table_id for update;
  if not found or v_table.status <> 'open' then
    raise exception 'table_not_found';
  end if;
  if v_table.owner_id is distinct from (select auth.uid()) then
    raise exception 'not_table_owner' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.table_seats where table_id = p_table_id and seat_no = p_seat and bot_id is not null
  ) then
    raise exception 'not_a_bot';
  end if;

  update public.table_seats set status = 'leaving' where table_id = p_table_id and seat_no = p_seat;
  if exists (select 1 from private.hands where table_id = p_table_id and status = 'active') then
    return 'leaving';
  end if;
  perform private.settle_seats(p_table_id);
  return 'left';
end;
$$;

revoke all on function public.add_bots(uuid, integer, integer) from public;
revoke all on function public.add_bots(uuid, integer, integer) from anon;
revoke all on function public.remove_bot(uuid, integer) from public;
revoke all on function public.remove_bot(uuid, integer) from anon;
grant execute on function public.add_bots(uuid, integer, integer) to authenticated;
grant execute on function public.remove_bot(uuid, integer) to authenticated;
