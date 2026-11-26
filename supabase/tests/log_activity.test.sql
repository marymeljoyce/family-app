-- Tests for public.log_activity (supabase/migrations/20261128000000_log_activity.sql).
-- Run: supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

------------------------------------------------------------------------------
-- Fixtures: family A (Manila) with two parents and a child; family B (UTC).
------------------------------------------------------------------------------

insert into auth.users (id, email) values
  ('11111111-1111-4111-8111-000000000001', 'ana@example.test'),
  ('11111111-1111-4111-8111-000000000002', 'ben@example.test'),
  ('11111111-1111-4111-8111-000000000003', 'cara@example.test');

insert into families (id, name, timezone) values
  ('22222222-2222-4222-8222-00000000000a', 'Family A', 'Asia/Manila'),
  ('22222222-2222-4222-8222-00000000000b', 'Family B', 'UTC');

insert into members (id, family_id, user_id, display_name, role, birthdate) values
  ('33333333-3333-4333-8333-0000000000a1', '22222222-2222-4222-8222-00000000000a', '11111111-1111-4111-8111-000000000001', 'Ana', 'parent', null),
  ('33333333-3333-4333-8333-0000000000a2', '22222222-2222-4222-8222-00000000000a', '11111111-1111-4111-8111-000000000002', 'Ben', 'parent', null),
  ('33333333-3333-4333-8333-0000000000a3', '22222222-2222-4222-8222-00000000000a', null, 'Leo', 'child', '2022-06-01'),
  ('33333333-3333-4333-8333-0000000000b1', '22222222-2222-4222-8222-00000000000b', '11111111-1111-4111-8111-000000000003', 'Cara', 'parent', null),
  ('33333333-3333-4333-8333-0000000000b2', '22222222-2222-4222-8222-00000000000b', null, 'Sam', 'child', '2021-01-01');

create temp table logged (k text primary key, id uuid);
-- The tests write to this table after switching to the authenticated role.
grant all on logged to authenticated;

------------------------------------------------------------------------------
-- As Ana
------------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000001","role":"authenticated"}', true);
set local role authenticated;

select lives_ok($$
  insert into logged values ('reading', public.log_activity(
    '22222222-2222-4222-8222-00000000000a', 'Reading together', '2026-11-17', '18:00', '19:15',
    'one_on_one', 'parent_led',
    array['33333333-3333-4333-8333-0000000000a1', '33333333-3333-4333-8333-0000000000a3']::uuid[],
    '33333333-3333-4333-8333-0000000000a1',
    '[{"child_id":"33333333-3333-4333-8333-0000000000a3","domain":"language"},
      {"child_id":"33333333-3333-4333-8333-0000000000a3","domain":"cognitive_creative"}]'::jsonb))
$$, 'a parent can log an activity');

select is((select starts_at from events where id = (select id from logged where k = 'reading')),
  '2026-11-17 10:00+00'::timestamptz, 'local 18:00 in Manila is stored as 10:00 UTC');
select is((select ends_at - starts_at from events where id = (select id from logged where k = 'reading')),
  interval '75 minutes', 'the duration is kept');
select is((select status from events where id = (select id from logged where k = 'reading')), 'done',
  'logged activities are done');
select is((select created_by from events where id = (select id from logged where k = 'reading')),
  '33333333-3333-4333-8333-0000000000a1'::uuid, 'created_by is the logging parent');
select is((select count(*)::int from event_attendees where event_id = (select id from logged where k = 'reading')), 2,
  'both attendees are saved');
select is((select member_id from event_attendees where event_id = (select id from logged where k = 'reading') and is_lead),
  '33333333-3333-4333-8333-0000000000a1'::uuid, 'the lead is marked');
select is((select count(*)::int from event_domains where event_id = (select id from logged where k = 'reading')), 2,
  'both domain tags are saved');

select lives_ok($$
  insert into logged values ('late', public.log_activity(
    '22222222-2222-4222-8222-00000000000a', 'Late story', '2026-11-29', '23:30', '00:30',
    'one_on_one', null,
    array['33333333-3333-4333-8333-0000000000a1', '33333333-3333-4333-8333-0000000000a3']::uuid[]))
$$, 'an activity can run past midnight');
select is((select ends_at from events where id = (select id from logged where k = 'late')),
  '2026-11-30 00:30+08'::timestamptz, 'an end before the start means the next day');

select lives_ok($$
  insert into logged values ('walk', public.log_activity(
    '22222222-2222-4222-8222-00000000000a', 'Walk alone', '2026-11-18', '20:30', '21:00',
    'personal', null, array['33333333-3333-4333-8333-0000000000a1']::uuid[], null, '[]'::jsonb, true))
$$, 'a private personal activity can be logged');

-- Validation (each failure leaves nothing behind)
select throws_ok($$ select public.log_activity('22222222-2222-4222-8222-00000000000a', '  ', '2026-11-17', '18:00', '19:00',
  'family', null, array['33333333-3333-4333-8333-0000000000a1']::uuid[]) $$, '22023', null, 'a title is required');
select throws_ok($$ select public.log_activity('22222222-2222-4222-8222-00000000000a', 'X', '2026-11-17', '18:00', '19:00',
  'party', null, array['33333333-3333-4333-8333-0000000000a1']::uuid[]) $$, '22023', null, 'an unknown time type is rejected');
select throws_ok($$ select public.log_activity('22222222-2222-4222-8222-00000000000a', 'X', '2026-11-17', '18:00', '19:00',
  'family', 'watching', array['33333333-3333-4333-8333-0000000000a1']::uuid[]) $$, '22023', null, 'an unknown involvement is rejected');
select throws_ok($$ select public.log_activity('22222222-2222-4222-8222-00000000000a', 'X', '2026-11-17', '18:00', '19:00',
  'family', null, '{}'::uuid[]) $$, '22023', null, 'at least one person is required');
select throws_ok($$ select public.log_activity('22222222-2222-4222-8222-00000000000a', 'X', '2026-11-17', '18:00', '18:00',
  'family', null, array['33333333-3333-4333-8333-0000000000a1']::uuid[]) $$, '22023', null, 'equal start and end are rejected');
select throws_ok($$ select public.log_activity('22222222-2222-4222-8222-00000000000a', 'X', '2026-11-17', '18:00', '19:00',
  'family', 'parent_led', array['33333333-3333-4333-8333-0000000000a3']::uuid[], '33333333-3333-4333-8333-0000000000a1') $$,
  '22023', null, 'the lead must be among the people there');
select throws_ok($$ select public.log_activity('22222222-2222-4222-8222-00000000000a', 'Bad tags', '2026-11-17', '18:00', '19:00',
  'family', null, array['33333333-3333-4333-8333-0000000000a1']::uuid[], null,
  '[{"child_id":"33333333-3333-4333-8333-0000000000a3","domain":"language"}]'::jsonb) $$,
  '22023', null, 'domain tags are only for children who were there');
select throws_ok($$ select public.log_activity('22222222-2222-4222-8222-00000000000a', 'Bad tags', '2026-11-17', '18:00', '19:00',
  'family', null, array['33333333-3333-4333-8333-0000000000a1', '33333333-3333-4333-8333-0000000000a3']::uuid[], null,
  '[{"child_id":"33333333-3333-4333-8333-0000000000a3","domain":"juggling"}]'::jsonb) $$,
  '22023', null, 'unknown domains are rejected');
select throws_ok($$ select public.log_activity('22222222-2222-4222-8222-00000000000a', 'Other family', '2026-11-17', '18:00', '19:00',
  'family', null, array['33333333-3333-4333-8333-0000000000b2']::uuid[]) $$,
  '23514', null, 'members of another family cannot be attendees');
select is((select count(*)::int from events where title in ('Bad tags', 'Other family')), 0,
  'a failed log leaves no event behind');

reset role;

------------------------------------------------------------------------------
-- As Ben: the private walk stays private
------------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000002","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*)::int from events where title = 'Walk alone'), 0, 'the other parent cannot see a private activity');
reset role;

------------------------------------------------------------------------------
-- As Cara (another family)
------------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000003","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$ select public.log_activity('22222222-2222-4222-8222-00000000000a', 'Intruder', '2026-11-17', '18:00', '19:00',
  'family', null, array['33333333-3333-4333-8333-0000000000b1']::uuid[]) $$,
  '42501', null, 'a parent in another family cannot log for this family');
reset role;

------------------------------------------------------------------------------
-- Logged activities feed the weekly statistics
------------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000001","role":"authenticated"}', true);
select is((
  select (f->>'value')::int
  from jsonb_array_elements(public.weekly_stats('22222222-2222-4222-8222-00000000000a', '2026-11-16', '2026-11-23 00:00+08')->'stats'->'facts') f
  where f->>'subject' = 'C1' and f->>'key' = 'one_on_one_minutes'), 75,
  'weekly_stats counts the logged one-on-one time');
select is((
  select (f->>'value')::int
  from jsonb_array_elements(public.weekly_stats('22222222-2222-4222-8222-00000000000a', '2026-11-16', '2026-11-23 00:00+08')->'stats'->'facts') f
  where f->>'subject' = 'C1' and f->>'key' = 'domain_minutes:language'), 75,
  'and its domain tags');

select * from finish();
rollback;
