-- Logging an activity. One call creates the event, its attendees and its
-- domain tags together, so a failure leaves nothing half-saved. Times are
-- given as local date and times in the family's timezone.
--
-- Runs as the caller (security invoker): the existing RLS policies and
-- integrity triggers apply exactly as for direct inserts.
-- Tests: supabase/tests/log_activity.test.sql

create function public.log_activity(
  p_family_id uuid,
  p_title text,
  p_date date,
  p_starts time,
  p_ends time,
  p_time_type text,
  p_involvement text default null,
  p_attendees uuid[] default '{}',
  p_lead uuid default null,
  p_domains jsonb default '[]',   -- [{ "child_id": "<uuid>", "domain": "language" }, ...]
  p_is_private boolean default false,
  p_notes text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_creator uuid;
  v_tz text;
  v_start timestamptz;
  v_end timestamptz;
  v_event uuid;
  v_attendees uuid[];
begin
  select m.id into v_creator
  from public.members m
  where m.family_id = p_family_id and m.user_id = auth.uid() and m.role = 'parent';
  if v_creator is null then
    raise exception 'only parents in this family can log activities' using errcode = '42501';
  end if;

  if coalesce(btrim(p_title), '') = '' then
    raise exception 'an activity needs a title' using errcode = '22023';
  end if;
  if p_date is null or p_starts is null or p_ends is null then
    raise exception 'an activity needs a date, a start time and an end time' using errcode = '22023';
  end if;
  if p_starts = p_ends then
    raise exception 'the start and end times are the same' using errcode = '22023';
  end if;
  if p_time_type is null or not (p_time_type = any (enum_range(null::public.time_type)::text[])) then
    raise exception 'unknown time type %', p_time_type using errcode = '22023';
  end if;
  if p_involvement is not null and not (p_involvement = any (enum_range(null::public.involvement)::text[])) then
    raise exception 'unknown involvement %', p_involvement using errcode = '22023';
  end if;

  v_attendees := array(select distinct a from unnest(coalesce(p_attendees, '{}')) as a where a is not null);
  if cardinality(v_attendees) = 0 then
    raise exception 'an activity needs at least one person' using errcode = '22023';
  end if;
  if p_lead is not null and not (p_lead = any (v_attendees)) then
    raise exception 'the person who led must be one of the people there' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_domains, '[]'::jsonb)) d
    where not ((d->>'child_id')::uuid = any (v_attendees))
  ) then
    raise exception 'domain tags are only for children who were there' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_domains, '[]'::jsonb)) d
    where not exists (select 1 from public.domains dm where dm.key = d->>'domain')
  ) then
    raise exception 'unknown development domain' using errcode = '22023';
  end if;

  select f.timezone into v_tz from public.families f where f.id = p_family_id;
  if v_tz is null or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = v_tz) then
    v_tz := 'UTC';
  end if;

  -- An end time earlier than the start means the activity ran past midnight.
  v_start := (p_date + p_starts) at time zone v_tz;
  if p_ends > p_starts then
    v_end := (p_date + p_ends) at time zone v_tz;
  else
    v_end := ((p_date + 1) + p_ends) at time zone v_tz;
  end if;

  insert into public.events (family_id, title, starts_at, ends_at, time_type, involvement, notes,
                             is_private, status, created_by)
  values (p_family_id, btrim(p_title), v_start, v_end, p_time_type::public.time_type,
          p_involvement::public.involvement, nullif(btrim(coalesce(p_notes, '')), ''),
          coalesce(p_is_private, false), 'done', v_creator)
  returning id into v_event;

  insert into public.event_attendees (event_id, member_id, is_lead)
  select v_event, a, a = p_lead
  from unnest(v_attendees) as a;

  insert into public.event_domains (event_id, child_id, domain_id)
  select distinct v_event, (d->>'child_id')::uuid, dm.id
  from jsonb_array_elements(coalesce(p_domains, '[]'::jsonb)) d
  join public.domains dm on dm.key = d->>'domain';

  return v_event;
end $$;

revoke all on function public.log_activity(uuid, text, date, time, time, text, text, uuid[], uuid, jsonb, boolean, text)
  from public, anon;
grant execute on function public.log_activity(uuid, text, date, time, time, text, text, uuid[], uuid, jsonb, boolean, text)
  to authenticated;
