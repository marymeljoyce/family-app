-- Weekly summary: family time windows, runs, feedback, and the functions that
-- compute statistics, gap candidates, slots and the rule-based result.
-- See docs/spec.md sections 2, 3, 5, 7, 8, 11 and 12.
-- Tests: supabase/tests/weekly_summary.test.sql
--
-- Every number shown to parents is computed here. The model only chooses and
-- words candidates; this file is also the full fallback when there is no AI.

------------------------------------------------------------------------------
-- 1. Tables
------------------------------------------------------------------------------

-- Times that usually work for the family. The only source of suggested slots.
create table family_time_windows (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references families(id) on delete cascade,
  member_id uuid references members(id) on delete cascade,   -- null = anyone
  weekday smallint not null check (weekday between 1 and 7), -- 1 = Monday
  starts_at time not null,
  ends_at time not null,
  purpose text not null default 'any' check (purpose in ('child_time', 'personal', 'any')),
  created_at timestamptz default now(),
  constraint family_time_windows_order check (ends_at > starts_at)
);

create index family_time_windows_family_idx on family_time_windows (family_id, weekday);

-- One row per summary request: what was shown, where it came from, and cost.
create table insight_runs (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references families(id) on delete cascade,
  week_start date not null,
  source text not null check (source in ('ai', 'rules', 'empty')),
  stats_hash text not null,
  prompt_version text not null,
  model text,
  summary text,
  opportunities jsonb not null default '[]',
  input_tokens int,
  output_tokens int,
  error text,
  model_called boolean not null default false,
  rate_limited boolean not null default false,
  created_by uuid references members(id) on delete set null,
  created_at timestamptz not null default now()
);

create index insight_runs_cache_idx on insight_runs (family_id, week_start, stats_hash, prompt_version);
create index insight_runs_calls_idx on insight_runs (family_id, created_at) where model_called;

-- insights: one row per opportunity shown, linked to its run.
alter table insights
  add column run_id uuid references insight_runs(id) on delete cascade,
  add column title text,
  add column description text,
  add column suggested_activity text,
  add column slot_starts_at timestamptz,
  add column slot_ends_at timestamptz,
  add column member_refs jsonb,
  add column candidate_kind text,
  add column rank smallint;

create index insights_run_idx on insights (run_id, rank);

-- A parent's "is this real?" answer for one opportunity (PRD metric).
create table insight_feedback (
  insight_id uuid not null references insights(id) on delete cascade,
  member_id uuid not null references members(id) on delete cascade,
  is_real boolean not null,
  created_at timestamptz not null default now(),
  primary key (insight_id, member_id)
);

------------------------------------------------------------------------------
-- 2. Integrity and RLS
------------------------------------------------------------------------------

create function private.family_time_windows_check()
returns trigger language plpgsql set search_path = ''
as $$
begin
  perform private.assert_member_of(new.member_id, new.family_id);
  return new;
end $$;

create trigger family_time_windows_check
  before insert or update on family_time_windows
  for each row execute function private.family_time_windows_check();

alter table family_time_windows enable row level security;
alter table insight_runs        enable row level security;
alter table insight_feedback    enable row level security;

create policy family_time_windows_select on family_time_windows for select to authenticated
  using (family_id in (select private.my_family_ids()));
create policy family_time_windows_insert on family_time_windows for insert to authenticated
  with check (private.is_parent_of(family_id));
create policy family_time_windows_update on family_time_windows for update to authenticated
  using (private.is_parent_of(family_id)) with check (private.is_parent_of(family_id));
create policy family_time_windows_delete on family_time_windows for delete to authenticated
  using (private.is_parent_of(family_id));

-- Runs are read-only for clients; written by save_weekly_run().
create policy insight_runs_select on insight_runs for select to authenticated
  using (family_id in (select private.my_family_ids()));

-- Feedback: visible to the family; each parent writes only their own answer,
-- only on their own family's opportunities.
create policy insight_feedback_select on insight_feedback for select to authenticated
  using (exists (select 1 from insights i where i.id = insight_feedback.insight_id));

create policy insight_feedback_insert on insight_feedback for insert to authenticated
  with check (exists (
    select 1
    from insights i
    join members m on m.id = insight_feedback.member_id
    where i.id = insight_feedback.insight_id
      and m.family_id = i.family_id
      and m.user_id = auth.uid()
      and m.role = 'parent'
  ));

create policy insight_feedback_update on insight_feedback for update to authenticated
  using (insight_feedback.member_id in (select private.my_member_ids()))
  with check (exists (
    select 1
    from insights i
    join members m on m.id = insight_feedback.member_id
    where i.id = insight_feedback.insight_id
      and m.family_id = i.family_id
      and m.user_id = auth.uid()
      and m.role = 'parent'
  ));

create policy insight_feedback_delete on insight_feedback for delete to authenticated
  using (insight_feedback.member_id in (select private.my_member_ids()));

------------------------------------------------------------------------------
-- 3. Internal helpers (private schema, not callable by clients)
------------------------------------------------------------------------------

-- The week to summarise: the given Monday, or the last completed week in tz.
create function private.resolve_week(p_tz text, p_week_start date, p_now timestamptz)
returns date language plpgsql stable set search_path = ''
as $$
begin
  if p_week_start is null then
    return (date_trunc('week', p_now at time zone p_tz))::date - 7;
  end if;
  if extract(isodow from p_week_start) <> 1 then
    raise exception 'week_start % is not a Monday', p_week_start using errcode = '22023';
  end if;
  return p_week_start;
end $$;

-- Done events overlapping [p_s, p_e), with minutes clipped to the window.
create function private.week_events(p_family_id uuid, p_s timestamptz, p_e timestamptz, p_tz text)
returns table (event_id uuid, minutes int, time_type text, involvement text, created_by uuid, local_day date)
language sql stable set search_path = ''
as $$
  select ev.id,
         floor(extract(epoch from (least(ev.ends_at, p_e) - greatest(ev.starts_at, p_s))) / 60)::int,
         ev.time_type::text,
         ev.involvement::text,
         ev.created_by,
         (greatest(ev.starts_at, p_s) at time zone p_tz)::date
  from public.events ev
  where ev.family_id = p_family_id
    and ev.status = 'done'
    and ev.starts_at < p_e
    and ev.ends_at > p_s
$$;

-- Finds or adds a slot in this call's slot table, returning its key.
create function private.wk_slot_key(p_s timestamptz, p_e timestamptz, p_members text[])
returns int language plpgsql set search_path = ''
as $$
declare
  v_key int;
begin
  select s.skey into v_key
  from pg_temp.wk_slots s
  where s.starts_at = p_s and s.ends_at = p_e and s.for_members = p_members;
  if v_key is null then
    insert into pg_temp.wk_slots (starts_at, ends_at, for_members)
    values (p_s, p_e, p_members)
    returning skey into v_key;
  end if;
  return v_key;
end $$;

-- Computes the bundle { stats, refs, slot_times, timezone_fallback } for one
-- family and week. Caller must have checked access. Uses temp tables that are
-- dropped at the start of each call and at commit.
create function private.weekly_compute(p_family_id uuid, p_week_start date, p_now timestamptz)
returns jsonb language plpgsql set search_path = ''
as $$
declare
  v_tz text;
  v_tz_fallback boolean := false;
  v_ws date;
  v_s timestamptz;
  v_e timestamptz;
  v_done int;
  v_days int;
  v_child_count int;
  v_parent_count int;
  v_logged_count int;
  v_total_led int;
  v_k int;
  v_ks timestamptz;
  v_ke timestamptz;
  v_logged_weeks int := 0;
  v_goal record;
  v_gs timestamptz;
  v_ge timestamptz;
  v_month_start date;
  v_month_end date;
  v_window_end date;
  v_target int;
  v_actual int;
  v_cand record;
  v_win record;
  v_busy record;
  v_day date;
  v_wstart timestamptz;
  v_wend timestamptz;
  v_cursor timestamptz;
  v_len int;
  v_len_goal int;
  v_opts text[];
  v_slot_members text[];
  v_slot_member_ids uuid[];
  v_is_personal boolean;
  v_result jsonb;
begin
  select f.timezone into v_tz from public.families f where f.id = p_family_id;
  if v_tz is null or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = v_tz) then
    v_tz := 'UTC';
    v_tz_fallback := true;
  end if;

  v_ws := private.resolve_week(v_tz, p_week_start, p_now);
  v_s := (v_ws::timestamp) at time zone v_tz;
  v_e := ((v_ws + 7)::timestamp) at time zone v_tz;

  drop table if exists pg_temp.wk_refs, pg_temp.wk_ev, pg_temp.wk_child_ev, pg_temp.wk_facts,
    pg_temp.wk_prev, pg_temp.wk_goals, pg_temp.wk_cands, pg_temp.wk_slots;

  create temp table wk_refs (member_id uuid, ref text, role text, birthdate date, ord int) on commit drop;
  create temp table wk_ev (event_id uuid, minutes int, time_type text, involvement text, created_by uuid, local_day date) on commit drop;
  create temp table wk_child_ev (child_id uuid, child_ref text, event_id uuid, minutes int, time_type text, created_by uuid) on commit drop;
  create temp table wk_facts (ord bigint, key text, subject text, label text, value int, unit text, id text) on commit drop;
  create temp table wk_prev (child_id uuid, domain_id int, minutes int) on commit drop;
  create temp table wk_goals (goal_id uuid, ref text, n int, metric text, target int, actual int,
    child_ref text, owner_ref text, domain_id int, time_type text, pct int) on commit drop;
  create temp table wk_cands (kind text, kind_rank int, severity text, pinned boolean, members text[],
    fact_keys text[], suggested_parent text, domain text, goal_ref text, sub text, slot_len int,
    slot_options text[] not null default '{}', id text) on commit drop;
  create temp table wk_slots (skey int generated by default as identity, starts_at timestamptz,
    ends_at timestamptz, for_members text[], id text) on commit drop;

  -- Refs: parents before children, then by created_at, then id.
  insert into pg_temp.wk_refs
  select m.id,
         case when m.role = 'parent' then 'P' else 'C' end
           || row_number() over (partition by m.role order by m.created_at, m.id),
         m.role,
         m.birthdate,
         row_number() over (order by (m.role <> 'parent'), m.created_at, m.id)
  from public.members m
  where m.family_id = p_family_id and m.role in ('parent', 'child');

  insert into pg_temp.wk_ev select * from private.week_events(p_family_id, v_s, v_e, v_tz);

  -- Each child's events: the child attended or the event was tagged for them.
  insert into pg_temp.wk_child_ev
  select r.member_id, r.ref, w.event_id, w.minutes, w.time_type, w.created_by
  from pg_temp.wk_refs r
  cross join pg_temp.wk_ev w
  where r.role = 'child'
    and (exists (select 1 from public.event_attendees a where a.event_id = w.event_id and a.member_id = r.member_id)
      or exists (select 1 from public.event_domains d where d.event_id = w.event_id and d.child_id = r.member_id));

  select count(*), count(distinct w.local_day) into v_done, v_days from pg_temp.wk_ev w;
  select count(*) filter (where r.role = 'child'), count(*) filter (where r.role = 'parent')
    into v_child_count, v_parent_count
  from pg_temp.wk_refs r;
  select count(*) into v_logged_count
  from pg_temp.wk_refs r
  where r.role = 'parent' and r.member_id in (select w.created_by from pg_temp.wk_ev w);

  ----------------------------------------------------------------------------
  -- Facts (section 5)
  ----------------------------------------------------------------------------

  insert into pg_temp.wk_facts (ord, key, subject, label, value, unit) values
    (1, 'done_events', 'family', 'activities logged this week', v_done, 'events'),
    (2, 'days_with_logs', 'family', 'days with at least one log', v_days, 'days');

  -- Per child: one-on-one minutes and sessions.
  insert into pg_temp.wk_facts (ord, key, subject, label, value, unit)
  select 1000000 + c.ord * 1000 + 1, 'one_on_one_minutes', c.ref, 'one-on-one minutes this week',
         coalesce((select sum(ce.minutes) from pg_temp.wk_child_ev ce
                   where ce.child_id = c.member_id and ce.time_type = 'one_on_one'), 0),
         'minutes'
  from pg_temp.wk_refs c where c.role = 'child';

  insert into pg_temp.wk_facts (ord, key, subject, label, value, unit)
  select 1000000 + c.ord * 1000 + 2, 'one_on_one_sessions', c.ref, 'one-on-one sessions this week',
         (select count(*) from pg_temp.wk_child_ev ce
          where ce.child_id = c.member_id and ce.time_type = 'one_on_one'),
         'sessions'
  from pg_temp.wk_refs c where c.role = 'child';

  -- Per child and parent: one-on-one minutes together. A one-on-one with no
  -- parent attendee is attributed to the parent who created it.
  insert into pg_temp.wk_facts (ord, key, subject, label, value, unit)
  select 1000000 + c.ord * 1000 + 10 + p.ord, 'one_on_one_minutes_with:' || p.ref, c.ref,
         'one-on-one minutes with ' || p.ref || ' this week',
         coalesce((select sum(ce.minutes) from pg_temp.wk_child_ev ce
                   where ce.child_id = c.member_id and ce.time_type = 'one_on_one'
                     and (exists (select 1 from public.event_attendees a
                                  where a.event_id = ce.event_id and a.member_id = p.member_id)
                       or (ce.created_by = p.member_id and not exists (
                             select 1 from public.event_attendees a
                             join pg_temp.wk_refs pr on pr.member_id = a.member_id and pr.role = 'parent'
                             where a.event_id = ce.event_id)))), 0),
         'minutes'
  from pg_temp.wk_refs c
  join pg_temp.wk_refs p on p.role = 'parent'
  where c.role = 'child';

  -- Per child and domain. An event tagged with two domains counts in both.
  insert into pg_temp.wk_facts (ord, key, subject, label, value, unit)
  select 1000000 + c.ord * 1000 + 100 + d.id, 'domain_minutes:' || d.key, c.ref,
         lower(d.label) || ' minutes this week',
         coalesce((select sum(w.minutes) from pg_temp.wk_ev w
                   where exists (select 1 from public.event_domains ed
                                 where ed.event_id = w.event_id and ed.child_id = c.member_id
                                   and ed.domain_id = d.id)), 0),
         'minutes'
  from pg_temp.wk_refs c
  cross join public.domains d
  where c.role = 'child';

  -- Previous 4 weeks, averaged over the weeks in which the family logged anything.
  for v_k in 1..4 loop
    v_ks := ((v_ws - 7 * v_k)::timestamp) at time zone v_tz;
    v_ke := ((v_ws - 7 * (v_k - 1))::timestamp) at time zone v_tz;
    if exists (select 1 from private.week_events(p_family_id, v_ks, v_ke, v_tz)) then
      v_logged_weeks := v_logged_weeks + 1;
      insert into pg_temp.wk_prev
      select c.member_id, d.id,
             coalesce((select sum(w.minutes) from private.week_events(p_family_id, v_ks, v_ke, v_tz) w
                       where exists (select 1 from public.event_domains ed
                                     where ed.event_id = w.event_id and ed.child_id = c.member_id
                                       and ed.domain_id = d.id)), 0)
      from pg_temp.wk_refs c
      cross join public.domains d
      where c.role = 'child';
    end if;
  end loop;

  if v_logged_weeks > 0 then
    insert into pg_temp.wk_facts (ord, key, subject, label, value, unit)
    select 1000000 + c.ord * 1000 + 200 + d.id, 'domain_minutes_prev4_avg:' || d.key, c.ref,
           lower(d.label) || ' minutes, recent weekly average',
           round(sum(pv.minutes)::numeric / v_logged_weeks)::int,
           'minutes'
    from pg_temp.wk_prev pv
    join pg_temp.wk_refs c on c.member_id = pv.child_id
    join public.domains d on d.id = pv.domain_id
    group by c.ord, c.ref, d.id, d.key, d.label;
  end if;

  -- Per parent and time type (private events included, as totals only).
  insert into pg_temp.wk_facts (ord, key, subject, label, value, unit)
  select 2000000 + p.ord * 1000 + t.n, 'time_type_minutes:' || t.tt::text, p.ref,
         replace(t.tt::text, '_', '-') || ' minutes this week',
         coalesce((select sum(w.minutes) from pg_temp.wk_ev w
                   where w.time_type = t.tt::text
                     and exists (select 1 from public.event_attendees a
                                 where a.event_id = w.event_id and a.member_id = p.member_id)), 0),
         'minutes'
  from pg_temp.wk_refs p
  cross join unnest(enum_range(null::public.time_type)) with ordinality as t(tt, n)
  where p.role = 'parent';

  insert into pg_temp.wk_facts (ord, key, subject, label, value, unit)
  select 2000000 + p.ord * 1000 + 100, 'parent_led_minutes', p.ref, 'parent-led minutes this week',
         coalesce((select sum(w.minutes) from pg_temp.wk_ev w
                   where w.involvement = 'parent_led'
                     and exists (select 1 from public.event_attendees a
                                 where a.event_id = w.event_id and a.member_id = p.member_id and a.is_lead)), 0),
         'minutes'
  from pg_temp.wk_refs p where p.role = 'parent';

  select coalesce(sum(f.value), 0) into v_total_led from pg_temp.wk_facts f where f.key = 'parent_led_minutes';
  if v_total_led > 0 then
    insert into pg_temp.wk_facts (ord, key, subject, label, value, unit)
    select 3000000 + p.ord, 'parent_led_share:' || p.ref, 'family',
           'share of parent-led minutes led by ' || p.ref,
           round(100.0 * f.value / v_total_led)::int,
           'percent'
    from pg_temp.wk_facts f
    join pg_temp.wk_refs p on p.ref = f.subject
    where f.key = 'parent_led_minutes';
  end if;

  -- Goals: week goals over the week; month goals month-to-date, pro-rated.
  for v_goal in
    select g.*, row_number() over (order by g.id) as n
    from public.goals g
    where g.family_id = p_family_id and g.active
    order by g.id
  loop
    if v_goal.period = 'week' then
      v_gs := v_s;
      v_ge := v_e;
      v_target := floor(v_goal.target)::int;
    else
      v_month_start := date_trunc('month', v_ws)::date;
      v_month_end := (v_month_start + interval '1 month')::date;
      v_window_end := least(v_ws + 7, v_month_end);
      v_gs := (v_month_start::timestamp) at time zone v_tz;
      v_ge := (v_window_end::timestamp) at time zone v_tz;
      v_target := floor(v_goal.target * (v_window_end - v_month_start) / (v_month_end - v_month_start))::int;
    end if;

    select case when v_goal.metric = 'minutes' then coalesce(sum(w.minutes), 0) else count(*) end
      into v_actual
    from private.week_events(p_family_id, v_gs, v_ge, v_tz) w
    where (v_goal.time_type is null or w.time_type = v_goal.time_type::text)
      and (v_goal.child_id is null
        or exists (select 1 from public.event_attendees a where a.event_id = w.event_id and a.member_id = v_goal.child_id)
        or exists (select 1 from public.event_domains d where d.event_id = w.event_id and d.child_id = v_goal.child_id))
      and (v_goal.domain_id is null
        or exists (select 1 from public.event_domains d
                   where d.event_id = w.event_id and d.domain_id = v_goal.domain_id
                     and (v_goal.child_id is null or d.child_id = v_goal.child_id)))
      and (v_goal.owner_member_id is null
        or exists (select 1 from public.event_attendees a where a.event_id = w.event_id and a.member_id = v_goal.owner_member_id));

    insert into pg_temp.wk_goals values (
      v_goal.id, 'G' || v_goal.n, v_goal.n, v_goal.metric, v_target, v_actual,
      (select r.ref from pg_temp.wk_refs r where r.member_id = v_goal.child_id),
      (select r.ref from pg_temp.wk_refs r where r.member_id = v_goal.owner_member_id),
      v_goal.domain_id, v_goal.time_type::text,
      case when v_target > 0 then floor(100.0 * v_actual / v_target)::int else 100 end);
  end loop;

  insert into pg_temp.wk_facts (ord, key, subject, label, value, unit)
  select 4000000 + g.n * 10 + 1, 'goal_actual:' || g.ref, coalesce(g.child_ref, g.owner_ref, 'family'),
         'progress toward goal ' || g.ref, g.actual,
         case when g.metric = 'minutes' then 'minutes' else 'sessions' end
  from pg_temp.wk_goals g;

  insert into pg_temp.wk_facts (ord, key, subject, label, value, unit)
  select 4000000 + g.n * 10 + 2, 'goal_target:' || g.ref, coalesce(g.child_ref, g.owner_ref, 'family'),
         'target for goal ' || g.ref, g.target,
         case when g.metric = 'minutes' then 'minutes' else 'sessions' end
  from pg_temp.wk_goals g;

  update pg_temp.wk_facts f set id = 'F' || x.n
  from (select ff.ord, row_number() over (order by ff.ord) as n from pg_temp.wk_facts ff) x
  where x.ord = f.ord;

  ----------------------------------------------------------------------------
  -- Candidates (section 7.2). None when nothing was logged.
  ----------------------------------------------------------------------------

  if v_done > 0 then
    -- one_on_one_zero (pinned)
    insert into pg_temp.wk_cands (kind, kind_rank, severity, pinned, members, fact_keys, sub)
    select 'one_on_one_zero', 1, 'high', true, array[c.ref],
           array[c.ref || '|one_on_one_minutes']
             || coalesce((select array[s.subject || '|one_on_one_minutes'] from pg_temp.wk_facts s
                          where s.key = 'one_on_one_minutes' and s.subject <> c.ref and s.value > 0
                          order by s.value desc, s.subject limit 1), '{}'::text[]),
           lpad(c.ord::text, 4, '0')
    from pg_temp.wk_refs c
    join pg_temp.wk_facts f on f.subject = c.ref and f.key = 'one_on_one_minutes'
    where c.role = 'child' and f.value = 0;

    -- one_on_one_imbalance (two or more children; zero is covered above)
    if v_child_count >= 2 then
      insert into pg_temp.wk_cands (kind, kind_rank, severity, pinned, members, fact_keys, sub)
      select 'one_on_one_imbalance', 2, 'medium', false, array[c.ref],
             array[c.ref || '|one_on_one_minutes', t.subject || '|one_on_one_minutes'],
             lpad(c.ord::text, 4, '0')
      from pg_temp.wk_refs c
      join pg_temp.wk_facts f on f.subject = c.ref and f.key = 'one_on_one_minutes'
      cross join lateral (
        select s.subject, s.value from pg_temp.wk_facts s
        where s.key = 'one_on_one_minutes' and s.subject <> c.ref
        order by s.value desc, s.subject limit 1) t
      where c.role = 'child'
        and f.value > 0
        and f.value < 0.5 * t.value
        and t.value - f.value >= 30;
    end if;

    -- personal_time_zero (pinned; only parents who logged this week)
    insert into pg_temp.wk_cands (kind, kind_rank, severity, pinned, members, fact_keys, sub)
    select 'personal_time_zero', 3, 'high', true, array[p.ref],
           array[p.ref || '|time_type_minutes:personal'],
           lpad(p.ord::text, 4, '0')
    from pg_temp.wk_refs p
    join pg_temp.wk_facts f on f.subject = p.ref and f.key = 'time_type_minutes:personal'
    where p.role = 'parent'
      and f.value = 0
      and p.member_id in (select w.created_by from pg_temp.wk_ev w);

    -- domain_drop
    insert into pg_temp.wk_cands (kind, kind_rank, severity, pinned, members, fact_keys, domain, sub)
    select 'domain_drop', 4, 'medium', false, array[c.ref],
           array[c.ref || '|domain_minutes:' || d.key, c.ref || '|domain_minutes_prev4_avg:' || d.key],
           d.key,
           lpad(c.ord::text, 4, '0') || ':' || lpad(d.id::text, 4, '0')
    from pg_temp.wk_refs c
    cross join public.domains d
    join pg_temp.wk_facts cur on cur.subject = c.ref and cur.key = 'domain_minutes:' || d.key
    join pg_temp.wk_facts av on av.subject = c.ref and av.key = 'domain_minutes_prev4_avg:' || d.key
    where c.role = 'child'
      and av.value >= 30
      and cur.value <= 0.5 * av.value;

    -- domain_zero (only for a child with at least 60 logged minutes)
    insert into pg_temp.wk_cands (kind, kind_rank, severity, pinned, members, fact_keys, domain, sub)
    select 'domain_zero', 5, 'low', false, array[c.ref],
           array[c.ref || '|domain_minutes:' || d.key],
           d.key,
           lpad(c.ord::text, 4, '0') || ':' || lpad(d.id::text, 4, '0')
    from pg_temp.wk_refs c
    cross join public.domains d
    join pg_temp.wk_facts cur on cur.subject = c.ref and cur.key = 'domain_minutes:' || d.key
    where c.role = 'child'
      and cur.value = 0
      and (select coalesce(sum(ce.minutes), 0) from pg_temp.wk_child_ev ce where ce.child_id = c.member_id) >= 60
      and not exists (select 1 from pg_temp.wk_cands k
                      where k.kind = 'domain_drop' and k.members[1] = c.ref and k.domain = d.key);

    -- load_imbalance (two or more parents, all of whom logged)
    if v_parent_count >= 2 and v_logged_count = v_parent_count and v_total_led >= 120 then
      insert into pg_temp.wk_cands (kind, kind_rank, severity, pinned, members, fact_keys, sub)
      select 'load_imbalance', 6, 'medium', false,
             (select array_agg(r.ref order by r.ord) from pg_temp.wk_refs r where r.role = 'parent'),
             array['family|' || f.key],
             '0000'
      from pg_temp.wk_facts f
      where f.key like 'parent_led_share:%' and f.value >= 75
      order by f.value desc, f.key
      limit 1;
    end if;

    -- goal_shortfall
    insert into pg_temp.wk_cands (kind, kind_rank, severity, pinned, members, fact_keys, goal_ref, sub)
    select 'goal_shortfall', 7, case when g.pct < 50 then 'medium' else 'low' end, false,
           case when g.child_ref is not null then array[g.child_ref]
                when g.owner_ref is not null then array[g.owner_ref]
                else '{}'::text[] end,
           array[coalesce(g.child_ref, g.owner_ref, 'family') || '|goal_actual:' || g.ref,
                 coalesce(g.child_ref, g.owner_ref, 'family') || '|goal_target:' || g.ref],
           g.ref,
           lpad(g.n::text, 4, '0')
    from pg_temp.wk_goals g
    where g.actual < g.target;

    -- suggested_parent: the parent (who logged) with the fewest one-on-one
    -- minutes with that child; omitted on a tie.
    update pg_temp.wk_cands k set suggested_parent = (
      select case when count(*) filter (where x.v = x.mn) = 1
                  then min(x.p) filter (where x.v = x.mn) end
      from (select p.ref as p, f.value as v, min(f.value) over () as mn
            from pg_temp.wk_refs p
            join pg_temp.wk_facts f on f.subject = k.members[1] and f.key = 'one_on_one_minutes_with:' || p.ref
            where p.role = 'parent' and p.member_id in (select w.created_by from pg_temp.wk_ev w)) x)
    where k.kind in ('one_on_one_zero', 'one_on_one_imbalance');
  end if;

  update pg_temp.wk_cands k set id = 'K' || x.n
  from (select kk.ctid as row_id, row_number() over (order by kk.kind_rank, kk.sub) as n from pg_temp.wk_cands kk) x
  where x.row_id = k.ctid;

  ----------------------------------------------------------------------------
  -- Slots (section 7.5): family windows minus planned events, sized by goals.
  ----------------------------------------------------------------------------

  for v_cand in select * from pg_temp.wk_cands k where k.kind <> 'load_imbalance' order by k.kind_rank, k.sub loop
    v_slot_members := array(
      select distinct x from unnest(v_cand.members || v_cand.suggested_parent) as x
      where x is not null order by x);
    v_slot_member_ids := array(select r.member_id from pg_temp.wk_refs r where r.ref = any (v_slot_members));
    continue when cardinality(v_slot_member_ids) = 0;
    v_is_personal := not exists (select 1 from pg_temp.wk_refs r where r.ref = any (v_slot_members) and r.role = 'child');

    v_len_goal := null;
    select case when g.metric = 'minutes' then greatest(15, least(60, g.target - g.actual)) else 30 end
      into v_len_goal
    from pg_temp.wk_goals g
    where g.actual < g.target
      and ((v_cand.kind = 'goal_shortfall' and g.ref = v_cand.goal_ref)
        or (v_cand.kind in ('one_on_one_zero', 'one_on_one_imbalance') and g.time_type = 'one_on_one'
            and (g.child_ref is null or g.child_ref = v_cand.members[1]))
        or (v_cand.kind = 'personal_time_zero' and g.time_type = 'personal'
            and (g.owner_ref is null or g.owner_ref = v_cand.members[1]))
        or (v_cand.kind in ('domain_drop', 'domain_zero')
            and g.domain_id = (select d.id from public.domains d where d.key = v_cand.domain)
            and (g.child_ref is null or g.child_ref = v_cand.members[1])))
    order by g.n
    limit 1;
    v_len := coalesce(v_len_goal, 30);

    v_opts := '{}';
    <<days>>
    for v_day in select gs::date from generate_series((v_ws + 7)::timestamp, (v_ws + 13)::timestamp, interval '1 day') gs loop
      for v_win in
        select w.starts_at, w.ends_at
        from public.family_time_windows w
        where w.family_id = p_family_id
          and w.weekday = extract(isodow from v_day)
          and w.purpose = any (case when v_is_personal then array['personal', 'any'] else array['child_time', 'any'] end)
          and (w.member_id is null or w.member_id = any (v_slot_member_ids))
        order by w.starts_at, w.ends_at
      loop
        v_wstart := greatest((v_day + v_win.starts_at) at time zone v_tz, p_now);
        v_wend := (v_day + v_win.ends_at) at time zone v_tz;
        continue when v_wend <= v_wstart;
        v_cursor := v_wstart;
        for v_busy in
          select ev.starts_at, ev.ends_at
          from public.events ev
          where ev.family_id = p_family_id
            and ev.status = 'planned'
            and ev.starts_at < v_wend
            and ev.ends_at > v_wstart
            and exists (select 1 from public.event_attendees a
                        where a.event_id = ev.id and a.member_id = any (v_slot_member_ids))
          order by ev.starts_at, ev.ends_at
        loop
          if v_busy.starts_at - v_cursor >= make_interval(mins => v_len) then
            v_opts := v_opts || private.wk_slot_key(v_cursor, v_cursor + make_interval(mins => v_len), v_slot_members)::text;
            exit days when cardinality(v_opts) >= 2;
          end if;
          v_cursor := greatest(v_cursor, v_busy.ends_at);
        end loop;
        if v_wend - v_cursor >= make_interval(mins => v_len) then
          v_opts := v_opts || private.wk_slot_key(v_cursor, v_cursor + make_interval(mins => v_len), v_slot_members)::text;
          exit days when cardinality(v_opts) >= 2;
        end if;
      end loop;
    end loop;

    update pg_temp.wk_cands k set slot_options = v_opts, slot_len = v_len where k.id = v_cand.id;
  end loop;

  update pg_temp.wk_slots s set id = 'S' || x.n
  from (select ss.skey, row_number() over (order by ss.starts_at, ss.ends_at, ss.for_members) as n from pg_temp.wk_slots ss) x
  where x.skey = s.skey;

  update pg_temp.wk_cands k set slot_options = coalesce((
    select array_agg(s.id order by o.n)
    from unnest(k.slot_options) with ordinality as o(skey, n)
    join pg_temp.wk_slots s on s.skey::text = o.skey), '{}');

  ----------------------------------------------------------------------------
  -- Bundle
  ----------------------------------------------------------------------------

  select jsonb_build_object(
    'stats', jsonb_build_object(
      'schema_version', 1,
      'week', jsonb_build_object(
        'start_local', v_ws,
        'end_local_exclusive', v_ws + 7,
        'timezone', v_tz),
      'data_quality', jsonb_build_object(
        'done_events', (select f.id from pg_temp.wk_facts f where f.key = 'done_events'),
        'days_with_logs', (select f.id from pg_temp.wk_facts f where f.key = 'days_with_logs'),
        'parents_who_logged', coalesce((
          select jsonb_agg(r.ref order by r.ord) from pg_temp.wk_refs r
          where r.role = 'parent' and r.member_id in (select w.created_by from pg_temp.wk_ev w)), '[]'::jsonb),
        'parent_count', v_parent_count,
        'thin_data', v_done < 3 or v_days < 2),
      'members', coalesce((
        select jsonb_agg(
                 case when r.role = 'child'
                      then jsonb_build_object('ref', r.ref, 'role', 'child',
                             'age_years', extract(year from age((v_ws + 6)::timestamp, r.birthdate::timestamp))::int)
                      else jsonb_build_object('ref', r.ref, 'role', 'parent') end
                 order by r.ord)
        from pg_temp.wk_refs r), '[]'::jsonb),
      'facts', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', f.id, 'key', f.key, 'subject', f.subject, 'label', f.label,
                 'value', f.value, 'unit', f.unit) order by f.ord)
        from pg_temp.wk_facts f), '[]'::jsonb),
      'candidates', coalesce((
        select jsonb_agg(
                 jsonb_build_object(
                   'id', k.id,
                   'kind', k.kind,
                   'severity', k.severity,
                   'pinned', k.pinned,
                   'members', to_jsonb(k.members),
                   'fact_ids', coalesce((
                     select jsonb_agg(f.id order by o.n)
                     from unnest(k.fact_keys) with ordinality as o(fk, n)
                     join pg_temp.wk_facts f on f.subject || '|' || f.key = o.fk), '[]'::jsonb),
                   'slot_options', to_jsonb(k.slot_options))
                 || case when k.suggested_parent is not null
                         then jsonb_build_object('suggested_parent', k.suggested_parent) else '{}'::jsonb end
                 || case when k.domain is not null
                         then jsonb_build_object('domain', k.domain) else '{}'::jsonb end
                 order by k.kind_rank, k.sub)
        from pg_temp.wk_cands k), '[]'::jsonb),
      'slots', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', s.id,
                 'day_label', to_char(z.l, 'FMDay'),
                 'part_of_day',
                   case when extract(isodow from z.l) in (6, 7) then
                          case when extract(hour from z.l) < 12 then 'weekend morning'
                               when extract(hour from z.l) < 17 then 'weekend afternoon'
                               else 'weekend evening' end
                        else
                          case when extract(hour from z.l) < 12 then 'morning'
                               when extract(hour from z.l) < 16 then 'afternoon'
                               when extract(hour from z.l) < 19 then 'late afternoon'
                               else 'evening' end
                   end,
                 'for_members', to_jsonb(s.for_members))
                 order by s.starts_at, s.ends_at, s.for_members)
        from pg_temp.wk_slots s
        cross join lateral (select s.starts_at at time zone v_tz as l) z), '[]'::jsonb)
    ),
    'refs', coalesce((select jsonb_object_agg(r.ref, r.member_id) from pg_temp.wk_refs r), '{}'::jsonb),
    'slot_times', coalesce((
      select jsonb_object_agg(s.id, jsonb_build_object('starts_at', s.starts_at, 'ends_at', s.ends_at))
      from pg_temp.wk_slots s), '{}'::jsonb),
    'timezone_fallback', v_tz_fallback
  ) into v_result;

  return v_result;
end $$;

-- One rule-based opportunity from a group of candidates of the same kind.
-- Fixed templates; tokens only, no numbers (section 8).
create function private.rules_opportunity(p_group jsonb, p_stats jsonb)
returns jsonb language plpgsql stable set search_path = ''
as $$
declare
  v_first jsonb := p_group->0;
  v_kind text := v_first->>'kind';
  v_n int := jsonb_array_length(p_group);
  v_m text := '{member:' || (v_first->'members'->>0) || '}';
  v_f1 text := '{fact:' || coalesce(v_first->'fact_ids'->>0, '') || '}';
  v_f2 text := '{fact:' || coalesce(v_first->'fact_ids'->>1, '') || '}';
  v_ids jsonb;
  v_members jsonb;
  v_severity text;
  v_names text;
  v_domain text := v_first->>'domain';
  v_label text;
  v_phrase text;
  v_activity text;
  v_other text;
  v_leader text;
  v_title text;
  v_desc text;
  v_act text;
begin
  select jsonb_agg(c->'id' order by o) into v_ids
  from jsonb_array_elements(p_group) with ordinality as t(c, o);

  select coalesce(jsonb_agg(x.m order by x.first_seen), '[]'::jsonb) into v_members
  from (select u.m, min(t.o * 1000 + u.mo) as first_seen
        from jsonb_array_elements(p_group) with ordinality as t(c, o)
        cross join jsonb_array_elements_text(t.c->'members') with ordinality as u(m, mo)
        group by u.m) x;

  select case max(case c->>'severity' when 'high' then 3 when 'medium' then 2 else 1 end)
           when 3 then 'high' when 2 then 'medium' else 'low' end
    into v_severity
  from jsonb_array_elements(p_group) c;

  select string_agg('{member:' || (c->'members'->>0) || '}', ' and ' order by o) into v_names
  from jsonb_array_elements(p_group) with ordinality as t(c, o);

  if v_domain is not null then
    select d.label into v_label from public.domains d where d.key = v_domain;
    v_phrase := case v_domain
      when 'physical' then 'active play'
      when 'language' then 'talking and reading'
      when 'social_emotional' then 'social play'
      when 'cognitive_creative' then 'creative play'
      when 'independence' then 'independent tasks'
      else 'play' end;
    v_activity := case v_domain
      when 'physical' then 'A run around the park or a dance in the living room.'
      when 'language' then 'Naming things together on a walk or at bath time.'
      when 'social_emotional' then 'A playdate, or talking together about how the day felt.'
      when 'cognitive_creative' then 'Drawing, building blocks, or a simple puzzle together.'
      when 'independence' then 'Letting ' || v_m || ' help with a small job, like setting the table.'
      else 'Something ' || v_m || ' enjoys, together.' end;
  end if;

  case v_kind
    when 'one_on_one_zero' then
      v_title := 'One-on-one time for ' || v_names;
      if v_n = 1 then
        v_desc := v_m || ' had ' || v_f1 || ' of one-on-one time this week.';
        v_act := case when v_first->>'suggested_parent' is not null
          then 'Some time with just {member:' || (v_first->>'suggested_parent') || '} and ' || v_m
               || ', doing something ' || v_m || ' picks.'
          else 'Some time with just you and ' || v_m || ', doing something ' || v_m || ' picks.' end;
      else
        select string_agg('{member:' || (c->'members'->>0) || '} had {fact:' || (c->'fact_ids'->>0) || '}', ', and ' order by o)
          || ' of one-on-one time this week.'
          into v_desc
        from jsonb_array_elements(p_group) with ordinality as t(c, o);
        v_act := 'Some time with each of them on their own, doing something they pick.';
      end if;

    when 'one_on_one_imbalance' then
      select f->>'subject' into v_other
      from jsonb_array_elements(p_stats->'facts') f where f->>'id' = v_first->'fact_ids'->>1;
      v_title := 'More one-on-one time for ' || v_m;
      v_desc := v_m || ' had ' || v_f1 || ' of one-on-one time this week, compared with ' || v_f2
                || ' for {member:' || coalesce(v_other, '') || '}.';
      v_act := 'A short activity ' || v_m || ' chooses, just with you.';

    when 'personal_time_zero' then
      v_title := 'A little time for ' || v_names;
      if v_n = 1 then
        v_desc := v_m || ' had ' || v_f1 || ' of personal time logged this week.';
      else
        select string_agg('{member:' || (c->'members'->>0) || '} had {fact:' || (c->'fact_ids'->>0) || '}', ', and ' order by o)
          || ' of personal time logged this week.'
          into v_desc
        from jsonb_array_elements(p_group) with ordinality as t(c, o);
      end if;
      v_act := 'Something just for you, whatever helps you recharge.';

    when 'domain_drop' then
      v_title := 'More ' || v_phrase || ' with ' || v_m;
      v_desc := coalesce(v_label, 'These') || ' activities for ' || v_m || ' came to ' || v_f1
                || ', down from a recent weekly average of ' || v_f2 || '.';
      v_act := v_activity;

    when 'domain_zero' then
      v_title := 'Some ' || v_phrase || ' for ' || v_m;
      v_desc := v_m || ' had ' || v_f1 || ' of ' || lower(coalesce(v_label, 'these')) || ' activities logged this week.';
      v_act := v_activity;

    when 'load_imbalance' then
      select split_part(f->>'key', ':', 2) into v_leader
      from jsonb_array_elements(p_stats->'facts') f where f->>'id' = v_first->'fact_ids'->>0;
      v_title := 'Sharing who leads';
      v_desc := '{member:' || coalesce(v_leader, '') || '} led ' || v_f1 || ' of the parent-led time this week.';
      v_act := 'Take turns leading bedtime or a weekend outing.';

    when 'goal_shortfall' then
      v_title := 'Progress on a family goal';
      v_desc := 'This week came to ' || v_f1 || ' against a goal of ' || v_f2 || '.';
      v_act := 'A small step toward it in the coming week.';

    else
      v_title := 'Something to consider';
      v_desc := 'Something in this week''s logs may be worth a look.';
      v_act := 'A small step in the coming week.';
  end case;

  return jsonb_build_object(
    'candidate_ids', v_ids,
    'kind', v_kind,
    'severity', v_severity,
    'member_refs', v_members,
    'title', v_title,
    'description', v_desc,
    'suggested_activity', v_act,
    'suggested_slot_id', v_first->'slot_options'->>0);
end $$;

-- The deterministic result (sections 7.4 and 8), same shape as the model's.
create function private.weekly_rules_from_bundle(p_bundle jsonb)
returns jsonb language plpgsql stable set search_path = ''
as $$
declare
  v_stats jsonb := p_bundle->'stats';
  v_done int;
  v_summary text;
  v_opps jsonb := '[]'::jsonb;
  v_group jsonb;
begin
  select (f->>'value')::int into v_done
  from jsonb_array_elements(v_stats->'facts') f
  where f->>'id' = v_stats->'data_quality'->>'done_events';

  if coalesce(v_done, 0) = 0 then
    return jsonb_build_object('summary', '', 'opportunities', '[]'::jsonb);
  end if;

  v_summary := '{fact:' || (v_stats->'data_quality'->>'done_events') || '} logged across {fact:'
               || (v_stats->'data_quality'->>'days_with_logs') || '}.';
  if (v_stats->'data_quality'->>'thin_data')::boolean then
    v_summary := v_summary || ' Only a few activities were logged, so this is a partial picture.';
  end if;
  if jsonb_array_length(v_stats->'candidates') = 0 then
    v_summary := v_summary || ' Nothing stands out this week.';
  end if;

  -- Pinned candidates first, grouped by kind, in candidate order.
  for v_group in
    select jsonb_agg(t.c order by t.o)
    from jsonb_array_elements(v_stats->'candidates') with ordinality as t(c, o)
    where (t.c->>'pinned')::boolean
    group by t.c->>'kind'
    order by min(t.o)
  loop
    exit when jsonb_array_length(v_opps) >= 3;
    v_opps := v_opps || jsonb_build_array(private.rules_opportunity(v_group, v_stats));
  end loop;

  -- Then the rest, by severity, then candidate order (kind, then member).
  for v_group in
    select jsonb_build_array(t.c)
    from jsonb_array_elements(v_stats->'candidates') with ordinality as t(c, o)
    where not (t.c->>'pinned')::boolean
    order by case t.c->>'severity' when 'high' then 3 when 'medium' then 2 else 1 end desc, t.o
  loop
    exit when jsonb_array_length(v_opps) >= 3;
    v_opps := v_opps || jsonb_build_array(private.rules_opportunity(v_group, v_stats));
  end loop;

  return jsonb_build_object('summary', v_summary, 'opportunities', v_opps);
end $$;

revoke all on function
  private.resolve_week(text, date, timestamptz),
  private.week_events(uuid, timestamptz, timestamptz, text),
  private.wk_slot_key(timestamptz, timestamptz, text[]),
  private.weekly_compute(uuid, date, timestamptz),
  private.rules_opportunity(jsonb, jsonb),
  private.weekly_rules_from_bundle(jsonb),
  private.family_time_windows_check()
from public;

------------------------------------------------------------------------------
-- 4. Client-callable functions (parents of the family only)
------------------------------------------------------------------------------

create function public.weekly_stats(
  p_family_id uuid,
  p_week_start date default null,
  p_now timestamptz default now()
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_parent_of(p_family_id) then
    raise exception 'not a parent in this family' using errcode = '42501';
  end if;
  return private.weekly_compute(p_family_id, p_week_start, p_now);
end $$;

create function public.weekly_opportunities_rules(
  p_family_id uuid,
  p_week_start date default null,
  p_now timestamptz default now()
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_parent_of(p_family_id) then
    raise exception 'not a parent in this family' using errcode = '42501';
  end if;
  return private.weekly_rules_from_bundle(private.weekly_compute(p_family_id, p_week_start, p_now));
end $$;

-- Model calls today (family timezone) for this week, the last call for the
-- family, and calls today across all families (global cap).
create function public.weekly_ai_call_stats(p_family_id uuid, p_week_start date)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_tz text;
  v_midnight timestamptz;
begin
  if not private.is_parent_of(p_family_id) then
    raise exception 'not a parent in this family' using errcode = '42501';
  end if;
  select f.timezone into v_tz from public.families f where f.id = p_family_id;
  if v_tz is null or not exists (select 1 from pg_catalog.pg_timezone_names z where z.name = v_tz) then
    v_tz := 'UTC';
  end if;
  v_midnight := (date_trunc('day', now() at time zone v_tz)) at time zone v_tz;

  return jsonb_build_object(
    'today', (select count(*) from public.insight_runs r
              where r.family_id = p_family_id and r.week_start = p_week_start
                and r.model_called and r.created_at >= v_midnight),
    'last_at', (select max(r.created_at) from public.insight_runs r
                where r.family_id = p_family_id and r.model_called),
    'global_today', (select count(*) from public.insight_runs r
                     where r.model_called
                       and r.created_at >= (date_trunc('day', now() at time zone 'UTC')) at time zone 'UTC'));
end $$;

-- Stores a run and one insights row per opportunity. Needed because insights
-- are read-only for clients. Member refs are mapped to member ids of this
-- family only; anything else is dropped.
create function public.save_weekly_run(p_run jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_fid uuid := (p_run->>'family_id')::uuid;
  v_week date := (p_run->>'week_start')::date;
  v_refs jsonb := coalesce(p_run->'refs', '{}'::jsonb);
  v_times jsonb := coalesce(p_run->'slot_times', '{}'::jsonb);
  v_run uuid;
  v_creator uuid;
  v_opp jsonb;
  v_rank int;
  v_slot text;
  v_iid uuid;
  v_ids jsonb := '[]'::jsonb;
begin
  if v_fid is null or not private.is_parent_of(v_fid) then
    raise exception 'not a parent in this family' using errcode = '42501';
  end if;
  if v_week is null or coalesce(p_run->>'source', '') not in ('ai', 'rules', 'empty') then
    raise exception 'run needs week_start and a source of ai, rules or empty' using errcode = '22023';
  end if;

  select m.id into v_creator
  from public.members m
  where m.family_id = v_fid and m.user_id = auth.uid();

  insert into public.insight_runs (family_id, week_start, source, stats_hash, prompt_version, model, summary,
    opportunities, input_tokens, output_tokens, error, model_called, rate_limited, created_by)
  values (v_fid, v_week, p_run->>'source', coalesce(p_run->>'stats_hash', ''), coalesce(p_run->>'prompt_version', ''),
    p_run->>'model', p_run->>'summary', coalesce(p_run->'opportunities', '[]'::jsonb),
    (p_run->>'input_tokens')::int, (p_run->>'output_tokens')::int, p_run->>'error',
    coalesce((p_run->>'model_called')::boolean, false), coalesce((p_run->>'rate_limited')::boolean, false),
    v_creator)
  returning id into v_run;

  for v_opp, v_rank in
    select t.e, t.o from jsonb_array_elements(coalesce(p_run->'opportunities', '[]'::jsonb)) with ordinality as t(e, o)
  loop
    v_slot := v_opp->>'suggested_slot_id';
    insert into public.insights (family_id, week_start, kind, member_id, message, severity, run_id, title,
      description, suggested_activity, slot_starts_at, slot_ends_at, member_refs, candidate_kind, rank)
    values (
      v_fid, v_week, coalesce(v_opp->>'kind', 'unknown'),
      (select m.id from public.members m
       where m.family_id = v_fid and m.id::text = v_refs->>(v_opp->'member_refs'->>0)),
      coalesce(v_opp->>'description', ''),
      coalesce(v_opp->>'severity', 'info'),
      v_run,
      v_opp->>'title',
      v_opp->>'description',
      v_opp->>'suggested_activity',
      (v_times->v_slot->>'starts_at')::timestamptz,
      (v_times->v_slot->>'ends_at')::timestamptz,
      coalesce((select jsonb_object_agg(r.ref, m.id)
                from jsonb_array_elements_text(v_opp->'member_refs') as r(ref)
                join public.members m on m.family_id = v_fid and m.id::text = v_refs->>r.ref), '{}'::jsonb),
      v_opp->>'kind',
      v_rank)
    returning id into v_iid;
    v_ids := v_ids || to_jsonb(v_iid);
  end loop;

  return jsonb_build_object('run_id', v_run, 'insight_ids', v_ids);
end $$;

revoke all on function
  public.weekly_stats(uuid, date, timestamptz),
  public.weekly_opportunities_rules(uuid, date, timestamptz),
  public.weekly_ai_call_stats(uuid, date),
  public.save_weekly_run(jsonb)
from public, anon;

grant execute on function
  public.weekly_stats(uuid, date, timestamptz),
  public.weekly_opportunities_rules(uuid, date, timestamptz),
  public.weekly_ai_call_stats(uuid, date),
  public.save_weekly_run(jsonb)
to authenticated;
