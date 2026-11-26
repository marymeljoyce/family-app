-- Acceptance tests for the weekly summary: statistics, gap rules, rule-based
-- fallback, slots, privacy and feedback (docs/spec.md section 13).
-- Run: supabase test db
--
-- Contract under test (from docs/spec.md sections 3, 7, 8 and 12):
--   public.weekly_stats(p_family_id uuid, p_week_start date, p_now timestamptz)
--     -> jsonb { stats, refs, slot_times }
--   public.weekly_opportunities_rules(p_family_id uuid, p_week_start date, p_now timestamptz)
--     -> jsonb { summary, opportunities }
--   tables family_time_windows, insight_runs, insight_feedback; new insights columns.
--
-- Fixture families
--   A: Asia/Manila. Parents Ana (P1) and Ben (P2), children Leo (C1, 4) and Mia (C2, 2).
--      Week of 2026-11-16: Mia has no one-on-one time; Ana logged but has no
--      personal time; Ben has a private personal event.
--      Time windows: Tue 17:30-18:00 and Sat 09:00-12:00 for child time,
--      Thu 20:30-21:30 personal for Ana. Goal: 60 min/week one-on-one for Mia.
--   B: UTC. One parent (Cara), one child (Sam). No time windows.

begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

------------------------------------------------------------------------------
-- Fixtures (inserted as postgres with no JWT, so the guard triggers allow it)
------------------------------------------------------------------------------

insert into auth.users (id, email) values
  ('11111111-1111-4111-8111-000000000001', 'ana@example.test'),
  ('11111111-1111-4111-8111-000000000002', 'ben@example.test'),
  ('11111111-1111-4111-8111-000000000003', 'cara@example.test');

insert into families (id, name, timezone) values
  ('22222222-2222-4222-8222-00000000000a', 'Family A', 'Asia/Manila'),
  ('22222222-2222-4222-8222-00000000000b', 'Family B', 'UTC');

insert into members (id, family_id, user_id, display_name, role, birthdate) values
  ('33333333-3333-4333-8333-0000000000a1', '22222222-2222-4222-8222-00000000000a', '11111111-1111-4111-8111-000000000001', 'Ana Reyes', 'parent', null),
  ('33333333-3333-4333-8333-0000000000a2', '22222222-2222-4222-8222-00000000000a', '11111111-1111-4111-8111-000000000002', 'Ben Reyes', 'parent', null),
  ('33333333-3333-4333-8333-0000000000a3', '22222222-2222-4222-8222-00000000000a', null, 'Leo Reyes', 'child', '2022-06-01'),
  ('33333333-3333-4333-8333-0000000000a4', '22222222-2222-4222-8222-00000000000a', null, 'Mia Reyes', 'child', '2024-05-01'),
  ('33333333-3333-4333-8333-0000000000b1', '22222222-2222-4222-8222-00000000000b', '11111111-1111-4111-8111-000000000003', 'Cara Santos', 'parent', null),
  ('33333333-3333-4333-8333-0000000000b2', '22222222-2222-4222-8222-00000000000b', null, 'Sam Santos', 'child', '2021-01-01');

insert into events (id, family_id, title, starts_at, ends_at, time_type, involvement, status, is_private, created_by) values
  -- Family A, week of 2026-11-16
  ('44444444-4444-4444-8444-000000000001', '22222222-2222-4222-8222-00000000000a', 'Reading with Leo', '2026-11-17 18:00+08', '2026-11-17 19:15+08', 'one_on_one', 'parent_led', 'done', false, '33333333-3333-4333-8333-0000000000a1'),
  ('44444444-4444-4444-8444-000000000002', '22222222-2222-4222-8222-00000000000a', 'Park', '2026-11-21 09:00+08', '2026-11-21 12:00+08', 'family', 'parent_led', 'done', false, '33333333-3333-4333-8333-0000000000a1'),
  ('44444444-4444-4444-8444-000000000003', '22222222-2222-4222-8222-00000000000a', 'Secret title xyz', '2026-11-18 20:30+08', '2026-11-18 21:30+08', 'personal', null, 'done', true, '33333333-3333-4333-8333-0000000000a2'),
  ('44444444-4444-4444-8444-000000000004', '22222222-2222-4222-8222-00000000000a', 'Office', '2026-11-16 08:00+08', '2026-11-16 17:00+08', 'work', null, 'done', false, '33333333-3333-4333-8333-0000000000a1'),
  -- Family A, crosses the 2026-11-30 week boundary (AC12)
  ('44444444-4444-4444-8444-000000000005', '22222222-2222-4222-8222-00000000000a', 'Late story', '2026-11-29 23:30+08', '2026-11-30 00:30+08', 'one_on_one', 'parent_led', 'done', false, '33333333-3333-4333-8333-0000000000a1'),
  -- Same instant in both families: Sunday in UTC, Monday 04:00 in Manila (AC13)
  ('44444444-4444-4444-8444-000000000006', '22222222-2222-4222-8222-00000000000a', 'Early swim', '2026-11-22 20:00+00', '2026-11-22 21:00+00', 'one_on_one', 'parent_led', 'done', false, '33333333-3333-4333-8333-0000000000a2'),
  ('44444444-4444-4444-8444-000000000007', '22222222-2222-4222-8222-00000000000b', 'Early swim', '2026-11-22 20:00+00', '2026-11-22 21:00+00', 'one_on_one', 'parent_led', 'done', false, '33333333-3333-4333-8333-0000000000b1'),
  -- Family A, planned next week: makes Mia busy on Saturday 09:00-09:30 (slots)
  ('44444444-4444-4444-8444-000000000008', '22222222-2222-4222-8222-00000000000a', 'Swim class', '2026-11-28 09:00+08', '2026-11-28 09:30+08', 'other', null, 'planned', false, '33333333-3333-4333-8333-0000000000a1');

insert into event_attendees (event_id, member_id, is_lead) values
  ('44444444-4444-4444-8444-000000000001', '33333333-3333-4333-8333-0000000000a1', true),
  ('44444444-4444-4444-8444-000000000001', '33333333-3333-4333-8333-0000000000a3', false),
  ('44444444-4444-4444-8444-000000000002', '33333333-3333-4333-8333-0000000000a1', true),
  ('44444444-4444-4444-8444-000000000002', '33333333-3333-4333-8333-0000000000a2', false),
  ('44444444-4444-4444-8444-000000000002', '33333333-3333-4333-8333-0000000000a3', false),
  ('44444444-4444-4444-8444-000000000002', '33333333-3333-4333-8333-0000000000a4', false),
  ('44444444-4444-4444-8444-000000000003', '33333333-3333-4333-8333-0000000000a2', false),
  ('44444444-4444-4444-8444-000000000004', '33333333-3333-4333-8333-0000000000a1', false),
  ('44444444-4444-4444-8444-000000000005', '33333333-3333-4333-8333-0000000000a1', true),
  ('44444444-4444-4444-8444-000000000005', '33333333-3333-4333-8333-0000000000a3', false),
  ('44444444-4444-4444-8444-000000000006', '33333333-3333-4333-8333-0000000000a2', true),
  ('44444444-4444-4444-8444-000000000006', '33333333-3333-4333-8333-0000000000a4', false),
  ('44444444-4444-4444-8444-000000000007', '33333333-3333-4333-8333-0000000000b1', true),
  ('44444444-4444-4444-8444-000000000007', '33333333-3333-4333-8333-0000000000b2', false),
  ('44444444-4444-4444-8444-000000000008', '33333333-3333-4333-8333-0000000000a1', false),
  ('44444444-4444-4444-8444-000000000008', '33333333-3333-4333-8333-0000000000a4', false);

insert into event_domains (event_id, child_id, domain_id)
select e, c, (select id from domains where key = d)
from (values
  ('44444444-4444-4444-8444-000000000001'::uuid, '33333333-3333-4333-8333-0000000000a3'::uuid, 'language'),
  ('44444444-4444-4444-8444-000000000002', '33333333-3333-4333-8333-0000000000a3', 'physical'),
  ('44444444-4444-4444-8444-000000000002', '33333333-3333-4333-8333-0000000000a4', 'physical'),
  ('44444444-4444-4444-8444-000000000005', '33333333-3333-4333-8333-0000000000a3', 'language'),
  ('44444444-4444-4444-8444-000000000006', '33333333-3333-4333-8333-0000000000a4', 'physical'),
  -- Sam's one event covers every domain, so the only gap in family B is Cara's personal time.
  ('44444444-4444-4444-8444-000000000007', '33333333-3333-4333-8333-0000000000b2', 'physical'),
  ('44444444-4444-4444-8444-000000000007', '33333333-3333-4333-8333-0000000000b2', 'language'),
  ('44444444-4444-4444-8444-000000000007', '33333333-3333-4333-8333-0000000000b2', 'social_emotional'),
  ('44444444-4444-4444-8444-000000000007', '33333333-3333-4333-8333-0000000000b2', 'cognitive_creative'),
  ('44444444-4444-4444-8444-000000000007', '33333333-3333-4333-8333-0000000000b2', 'independence')
) as t(e, c, d);

insert into goals (id, family_id, owner_member_id, title, metric, target, period, time_type, child_id, active) values
  ('55555555-5555-4555-8555-0000000000a1', '22222222-2222-4222-8222-00000000000a', null, 'Goal title xyz', 'minutes', 60, 'week', 'one_on_one', '33333333-3333-4333-8333-0000000000a4', true);

insert into family_time_windows (family_id, member_id, weekday, starts_at, ends_at, purpose) values
  ('22222222-2222-4222-8222-00000000000a', null, 2, '17:30', '18:00', 'child_time'),
  ('22222222-2222-4222-8222-00000000000a', null, 6, '09:00', '12:00', 'child_time'),
  ('22222222-2222-4222-8222-00000000000a', '33333333-3333-4333-8333-0000000000a1', 4, '20:30', '21:30', 'personal');

------------------------------------------------------------------------------
-- Helpers
------------------------------------------------------------------------------

create function pg_temp.ref(b jsonb, member uuid) returns text language sql as $$
  select key from jsonb_each_text(b->'refs') where value = member::text
$$;

create function pg_temp.fact(b jsonb, subject text, fkey text) returns int language sql as $$
  select (f->>'value')::int from jsonb_array_elements(b->'stats'->'facts') f
  where f->>'subject' = subject and f->>'key' = fkey
$$;

create function pg_temp.candidate(b jsonb, kind text, member_ref text) returns jsonb language sql as $$
  select c from jsonb_array_elements(b->'stats'->'candidates') c
  where c->>'kind' = kind and c->'members' ? member_ref
  limit 1
$$;

create function pg_temp.has_opportunity(o jsonb, kind text, member_ref text) returns boolean language sql as $$
  select exists (
    select 1 from jsonb_array_elements(o->'opportunities') x
    where x->>'kind' = kind and x->'member_refs' ? member_ref
  )
$$;

create function pg_temp.opportunity_count(o jsonb) returns int language sql as $$
  select jsonb_array_length(o->'opportunities')
$$;

-- All prose in a result, with tokens and the phrase "one-on-one" removed.
create function pg_temp.prose(o jsonb) returns text language sql as $$
  select regexp_replace(
    regexp_replace(
      concat_ws(' ', o->>'summary', (
        select string_agg(concat_ws(' ', x->>'title', x->>'description', x->>'suggested_activity'), ' ')
        from jsonb_array_elements(o->'opportunities') x)),
      '\{(fact|member):[A-Za-z0-9]+\}', '', 'g'),
    'one-on-one', '', 'gi')
$$;

create function pg_temp.slot_time(b jsonb, slot_id text, field text) returns timestamptz language sql as $$
  select (b->'slot_times'->slot_id->>field)::timestamptz
$$;

-- Results are computed once, as postgres with each parent's JWT claims set.
-- auth.uid() reads the claims, so the functions' parent check applies.
create temp table res (k text primary key, b jsonb, o jsonb);

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000001","role":"authenticated"}', true);

insert into res values
  ('a_1116', public.weekly_stats('22222222-2222-4222-8222-00000000000a', '2026-11-16', '2026-11-23 00:00+08'),
             public.weekly_opportunities_rules('22222222-2222-4222-8222-00000000000a', '2026-11-16', '2026-11-23 00:00+08')),
  ('a_1123', public.weekly_stats('22222222-2222-4222-8222-00000000000a', '2026-11-23', '2026-11-30 00:00+08'), null),
  ('a_1130', public.weekly_stats('22222222-2222-4222-8222-00000000000a', '2026-11-30', '2026-12-07 00:00+08'), null),
  ('a_1102', public.weekly_stats('22222222-2222-4222-8222-00000000000a', '2026-11-02', '2026-11-09 00:00+08'),
             public.weekly_opportunities_rules('22222222-2222-4222-8222-00000000000a', '2026-11-02', '2026-11-09 00:00+08')),
  ('a_default', public.weekly_stats('22222222-2222-4222-8222-00000000000a', null, '2026-11-26 12:00+08'), null),
  ('a_1116_again', public.weekly_stats('22222222-2222-4222-8222-00000000000a', '2026-11-16', '2026-11-23 00:00+08'),
                   public.weekly_opportunities_rules('22222222-2222-4222-8222-00000000000a', '2026-11-16', '2026-11-23 00:00+08'));

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000003","role":"authenticated"}', true);

insert into res values
  ('b_1116', public.weekly_stats('22222222-2222-4222-8222-00000000000b', '2026-11-16', '2026-11-23 00:00+00'),
             public.weekly_opportunities_rules('22222222-2222-4222-8222-00000000000b', '2026-11-16', '2026-11-23 00:00+00')),
  ('b_1123', public.weekly_stats('22222222-2222-4222-8222-00000000000b', '2026-11-23', '2026-11-30 00:00+00'), null);

------------------------------------------------------------------------------
-- Week resolution
------------------------------------------------------------------------------

select is((select b->'stats'->'week'->>'start_local' from res where k = 'a_default'), '2026-11-16',
  'with no week_start, the last completed week in the family timezone is used');

select is((select b->'stats'->'week'->>'timezone' from res where k = 'a_1116'), 'Asia/Manila',
  'the week is reported in the family timezone');

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000001","role":"authenticated"}', true);
select throws_ok(
  $$ select public.weekly_stats('22222222-2222-4222-8222-00000000000a', '2026-11-18', now()) $$,
  '22023', null, 'a week_start that is not a Monday is rejected');

------------------------------------------------------------------------------
-- AC1: a child with no one-on-one time is named
------------------------------------------------------------------------------

select is((select pg_temp.fact(b, pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a4'), 'one_on_one_minutes') from res where k = 'a_1116'), 0,
  'AC1: Mia has 0 one-on-one minutes in the week of 2026-11-16');

select is((select pg_temp.fact(b, pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a3'), 'one_on_one_minutes') from res where k = 'a_1116'), 75,
  'AC1: Leo has 75 one-on-one minutes in the week of 2026-11-16');

select is((select (pg_temp.candidate(b, 'one_on_one_zero', pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a4'))->>'pinned')::boolean from res where k = 'a_1116'), true,
  'AC1: a pinned one_on_one_zero candidate exists for Mia');

select ok((select pg_temp.has_opportunity(o, 'one_on_one_zero', pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a4')) from res where k = 'a_1116'),
  'AC1: the rule-based result names Mia in a one_on_one_zero opportunity');

select ok((select pg_temp.candidate(b, 'one_on_one_imbalance', pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a4')) is null from res where k = 'a_1116'),
  'one_on_one_imbalance does not repeat a child who already has one_on_one_zero');

------------------------------------------------------------------------------
-- AC2: a parent with no personal time is flagged
------------------------------------------------------------------------------

select is((select pg_temp.fact(b, pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a1'), 'time_type_minutes:personal') from res where k = 'a_1116'), 0,
  'AC2: Ana has 0 personal minutes');

select ok((select pg_temp.has_opportunity(o, 'personal_time_zero', pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a1')) from res where k = 'a_1116'),
  'AC2: the rule-based result flags Ana''s personal time');

select ok((select not pg_temp.has_opportunity(o, 'personal_time_zero', pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a2')) from res where k = 'a_1116'),
  'AC2: Ben, who has personal time, is not flagged');

------------------------------------------------------------------------------
-- AC5 and AC6: pinned candidates and count
------------------------------------------------------------------------------

select ok((select pg_temp.opportunity_count(o) between 2 and 3 from res where k = 'a_1116'),
  'AC6: family A, with several candidates, gets 2 or 3 opportunities');

select ok((select
    pg_temp.has_opportunity(o, 'one_on_one_zero', pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a4'))
    and pg_temp.has_opportunity(o, 'personal_time_zero', pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a1'))
  from res where k = 'a_1116'),
  'AC5: both pinned gaps are in the rule-based result');

------------------------------------------------------------------------------
-- AC11: empty week
------------------------------------------------------------------------------

select is((select pg_temp.fact(b, 'family', 'done_events') from res where k = 'a_1102'), 0,
  'AC11: the week of 2026-11-02 has no done events');

select is((select jsonb_array_length(b->'stats'->'candidates') from res where k = 'a_1102'), 0,
  'AC11: an empty week has no candidates');

select is((select pg_temp.opportunity_count(o) from res where k = 'a_1102'), 0,
  'AC11: an empty week has no opportunities');

------------------------------------------------------------------------------
-- AC12: week boundary (Sunday 23:30 to Monday 00:30, Manila)
------------------------------------------------------------------------------

select is((select pg_temp.fact(b, pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a3'), 'one_on_one_minutes') from res where k = 'a_1123'), 30,
  'AC12: the boundary event gives Leo 30 minutes in the week of 2026-11-23');

select is((select pg_temp.fact(b, pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a3'), 'one_on_one_minutes') from res where k = 'a_1130'), 30,
  'AC12: and 30 minutes in the week of 2026-11-30');

------------------------------------------------------------------------------
-- AC13: timezone (2026-11-22 20:00 UTC)
------------------------------------------------------------------------------

select is((select pg_temp.fact(b, pg_temp.ref(b, '33333333-3333-4333-8333-0000000000b2'), 'one_on_one_minutes') from res where k = 'b_1116'), 60,
  'AC13: in UTC the event falls on Sunday, in the week of 2026-11-16');

select is((select coalesce(pg_temp.fact(b, pg_temp.ref(b, '33333333-3333-4333-8333-0000000000b2'), 'one_on_one_minutes'), 0) from res where k = 'b_1123'), 0,
  'AC13: in UTC it is not in the week of 2026-11-23');

select is((select pg_temp.fact(b, pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a4'), 'one_on_one_minutes') from res where k = 'a_1123'), 60,
  'AC13: in Manila the same instant is Monday 04:00, in the week of 2026-11-23');

------------------------------------------------------------------------------
-- AC14 and no padding: single-child family
------------------------------------------------------------------------------

select is((select count(*)::int from res, jsonb_array_elements(b->'stats'->'candidates') c
           where k = 'b_1116' and c->>'kind' = 'one_on_one_imbalance'), 0,
  'AC14: a single-child family gets no one_on_one_imbalance candidate');

select is((select count(*)::int from res, jsonb_array_elements(b->'stats'->'facts') f
           where k = 'b_1116' and f->>'subject' like 'C%' and f->>'subject' <> pg_temp.ref(b, '33333333-3333-4333-8333-0000000000b2')), 0,
  'AC14: no fact is about a sibling');

select is((select jsonb_array_length(b->'stats'->'candidates') from res where k = 'b_1116'), 1,
  'single child: exactly one gap fires for family B');

select is((select pg_temp.opportunity_count(o) from res where k = 'b_1116'), 1,
  'single child: only the gap that fires is shown, with no padding to two');

select ok((select pg_temp.has_opportunity(o, 'personal_time_zero', pg_temp.ref(b, '33333333-3333-4333-8333-0000000000b1')) from res where k = 'b_1116'),
  'single child: the one card is Cara''s personal time');

select is((select (b->'stats'->'data_quality'->>'thin_data')::boolean from res where k = 'b_1116'), true,
  'one event on one day is marked as thin data');

------------------------------------------------------------------------------
-- AC15 and AC16: private events and what the statistics contain
------------------------------------------------------------------------------

select is((select pg_temp.fact(b, pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a2'), 'time_type_minutes:personal') from res where k = 'a_1116'), 60,
  'AC15: Ben''s private personal event counts toward his minutes, computed as Ana');

select ok((select (b->'stats')::text not like '%Secret title%' and (b->'stats')::text not like '%Reading with Leo%' from res where k = 'a_1116'),
  'AC15/AC16: no event titles in the statistics');

select ok((select (b->'stats')::text not like '%Goal title%' from res where k = 'a_1116'),
  'AC16: no goal titles in the statistics');

select ok((select (b->'stats')::text not like '%Reyes%' and (b->'stats')::text not like '%Santos%' from res where k in ('a_1116')),
  'AC16: no display names in the statistics');

select ok((select (b->'stats')::text not like '%2024-05-01%' and (b->'stats')::text not like '%2022-06-01%' from res where k = 'a_1116'),
  'AC16: no birthdates in the statistics');

select ok((select (b->'stats')::text !~ '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}' from res where k = 'a_1116'),
  'AC16: no uuids in the statistics');

select ok((select (b->'stats')::text not like '%slot_times%' and (b->'stats')::text not like '%2026-11-28T%' from res where k = 'a_1116'),
  'AC16: no exact slot times in the statistics');

select is((select (m->>'age_years')::int from res, jsonb_array_elements(b->'stats'->'members') m
           where k = 'a_1116' and m->>'ref' = pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a4')), 2,
  'children are described by age in whole years');

------------------------------------------------------------------------------
-- AC3 and AC17 on the rule-based path: no numbers, no judging words
------------------------------------------------------------------------------

select ok((select bool_and(pg_temp.prose(o) !~ '[0-9]') from res where o is not null),
  'AC3: rule-based text has no digits outside tokens');

select ok((select bool_and(pg_temp.prose(o) !~* '\m(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|hundred|once|twice|half|double|dozen|single)\M|couple of') from res where o is not null),
  'AC3: rule-based text has no number words');

select ok((select bool_and(pg_temp.prose(o) !~* '\m(fail|failed|failing|neglect[a-z]*|behind|lacking|poor|bad|worst|guilt[a-z]*|must)\M|should have') from res where o is not null),
  'AC17: rule-based text has no judging words');

------------------------------------------------------------------------------
-- AC18: determinism
------------------------------------------------------------------------------

select is((select b::text from res where k = 'a_1116'), (select b::text from res where k = 'a_1116_again'),
  'AC18: weekly_stats is byte-identical on repeat');

select is((select o::text from res where k = 'a_1116'), (select o::text from res where k = 'a_1116_again'),
  'AC18: the rule-based result is byte-identical on repeat');

------------------------------------------------------------------------------
-- Slots come from the family's windows, planned events and goals (spec 7.5)
------------------------------------------------------------------------------

-- Mia's one-on-one goal needs 60 minutes, so the 30-minute Tuesday window is
-- skipped. Saturday 09:00-12:00 minus the planned swim (09:00-09:30) gives 09:30-10:30.
select is((select pg_temp.slot_time(b, pg_temp.candidate(b, 'one_on_one_zero', pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a4'))->'slot_options'->>0, 'starts_at')
           from res where k = 'a_1116'), '2026-11-28 09:30+08'::timestamptz,
  'slots: Mia''s first slot starts after the planned swim, on Saturday at 09:30');

select is((select pg_temp.slot_time(b, pg_temp.candidate(b, 'one_on_one_zero', pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a4'))->'slot_options'->>0, 'ends_at')
           from res where k = 'a_1116'), '2026-11-28 10:30+08'::timestamptz,
  'slots: its length comes from the 60-minute goal');

select is((select jsonb_array_length(pg_temp.candidate(b, 'one_on_one_zero', pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a4'))->'slot_options')
           from res where k = 'a_1116'), 1,
  'slots: the Tuesday window is too short for the goal and is not offered');

select is((select pg_temp.slot_time(b, pg_temp.candidate(b, 'personal_time_zero', pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a1'))->'slot_options'->>0, 'starts_at')
           from res where k = 'a_1116'), '2026-11-26 20:30+08'::timestamptz,
  'slots: Ana''s personal slot is in her own Thursday window');

select is((select pg_temp.slot_time(b, pg_temp.candidate(b, 'personal_time_zero', pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a1'))->'slot_options'->>0, 'ends_at')
           from res where k = 'a_1116'), '2026-11-26 21:00+08'::timestamptz,
  'slots: with no matching goal, a slot is 30 minutes');

select is((select jsonb_array_length(pg_temp.candidate(b, 'load_imbalance', pg_temp.ref(b, '33333333-3333-4333-8333-0000000000a1'))->'slot_options')
           from res where k = 'a_1116'), 0,
  'slots: load_imbalance gets no slot');

select is((select count(*)::int from res, jsonb_array_elements(b->'stats'->'candidates') c
           where k = 'b_1116' and jsonb_array_length(c->'slot_options') > 0), 0,
  'slots: a family with no time windows gets no slots at all');

select ok((select bool_and(x->'suggested_slot_id' = 'null'::jsonb) from res, jsonb_array_elements(o->'opportunities') x where k = 'b_1116'),
  'slots: with no slots, the rule-based cards have no suggested time');

------------------------------------------------------------------------------
-- Access: only parents in the family
------------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000003","role":"authenticated"}', true);

select throws_ok(
  $$ select public.weekly_stats('22222222-2222-4222-8222-00000000000a', '2026-11-16', now()) $$,
  '42501', null, 'a parent in another family cannot read family A''s statistics');

select throws_ok(
  $$ select public.weekly_opportunities_rules('22222222-2222-4222-8222-00000000000a', '2026-11-16', now()) $$,
  '42501', null, 'a parent in another family cannot read family A''s opportunities');

------------------------------------------------------------------------------
-- AC15 (RLS): the other parent can't see a private event's title
------------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000001","role":"authenticated"}', true);
set local role authenticated;

select is((select count(*)::int from events where id = '44444444-4444-4444-8444-000000000003'), 0,
  'AC15: Ana cannot see Ben''s private event');

reset role;

------------------------------------------------------------------------------
-- AC19: feedback on an opportunity
------------------------------------------------------------------------------

insert into insight_runs (id, family_id, week_start, source, stats_hash, prompt_version) values
  ('66666666-6666-4666-8666-000000000001', '22222222-2222-4222-8222-00000000000a', '2026-11-16', 'rules', 'test', 'test');

insert into insights (id, family_id, week_start, kind, message, run_id) values
  ('77777777-7777-4777-8777-000000000001', '22222222-2222-4222-8222-00000000000a', '2026-11-16', 'one_on_one_zero', '', '66666666-6666-4666-8666-000000000001');

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000001","role":"authenticated"}', true);
set local role authenticated;

select lives_ok(
  $$ insert into insight_feedback (insight_id, member_id, is_real)
     values ('77777777-7777-4777-8777-000000000001', '33333333-3333-4333-8333-0000000000a1', true) $$,
  'AC19: a parent can mark an opportunity as real');

select lives_ok(
  $$ update insight_feedback set is_real = false
     where insight_id = '77777777-7777-4777-8777-000000000001' and member_id = '33333333-3333-4333-8333-0000000000a1' $$,
  'AC19: and change their answer later');

select is((select is_real from insight_feedback
           where insight_id = '77777777-7777-4777-8777-000000000001' and member_id = '33333333-3333-4333-8333-0000000000a1'), false,
  'AC19: the changed answer is stored');

select throws_ok(
  $$ insert into insight_feedback (insight_id, member_id, is_real)
     values ('77777777-7777-4777-8777-000000000001', '33333333-3333-4333-8333-0000000000a1', true) $$,
  '23505', null, 'AC19: one answer per parent per opportunity');

select throws_ok(
  $$ insert into insight_feedback (insight_id, member_id, is_real)
     values ('77777777-7777-4777-8777-000000000001', '33333333-3333-4333-8333-0000000000a2', true) $$,
  '42501', null, 'AC19: a parent cannot answer on behalf of another parent');

reset role;
select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000003","role":"authenticated"}', true);
set local role authenticated;

select throws_ok(
  $$ insert into insight_feedback (insight_id, member_id, is_real)
     values ('77777777-7777-4777-8777-000000000001', '33333333-3333-4333-8333-0000000000b1', true) $$,
  '42501', null, 'AC19: a parent in another family cannot give feedback');

select is((select count(*)::int from insight_feedback), 0,
  'AC19: a parent in another family cannot see the feedback');

reset role;

select * from finish();
rollback;
