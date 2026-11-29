-- Face cams at private tables. Safe to run more than once.
--
--   * Video goes directly between players' browsers (WebRTC). Supabase only
--     carries the short set-up messages, on a private Realtime channel per
--     table named 'cam:<table id>'.
--   * Only players seated at that table, and only at private (room code)
--     tables, may join the channel or send on it. These policies apply to
--     private channels only; the existing table and lobby channels are not
--     affected.
--   * No video or images are stored anywhere.

-- May the caller use face cams at this table? Seated, private, open.
create or replace function public.can_use_face_cam(p_table_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.poker_tables t
      join public.table_seats s on s.table_id = t.id
     where t.id = p_table_id
       and t.is_private
       and t.status = 'open'
       and s.user_id = (select auth.uid())
  );
$$;

-- The same check for a Realtime topic such as 'cam:6f1c...'.
create or replace function public.can_use_face_cam_topic(p_topic text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_topic is null
     or p_topic !~ '^cam:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return public.can_use_face_cam(substr(p_topic, 5)::uuid);
end;
$$;

revoke all on function public.can_use_face_cam(uuid) from public;
revoke all on function public.can_use_face_cam(uuid) from anon;
revoke all on function public.can_use_face_cam_topic(text) from public;
revoke all on function public.can_use_face_cam_topic(text) from anon;
grant execute on function public.can_use_face_cam(uuid) to authenticated;
grant execute on function public.can_use_face_cam_topic(text) to authenticated;

-- Realtime authorisation for the private face cam channels.
drop policy if exists "Face cam channel: receive" on realtime.messages;
create policy "Face cam channel: receive" on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension in ('broadcast', 'presence')
    and public.can_use_face_cam_topic((select realtime.topic()))
  );

drop policy if exists "Face cam channel: send" on realtime.messages;
create policy "Face cam channel: send" on realtime.messages
  for insert to authenticated
  with check (
    realtime.messages.extension in ('broadcast', 'presence')
    and public.can_use_face_cam_topic((select realtime.topic()))
  );
