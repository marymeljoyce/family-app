-- Tests for table privileges (supabase/migrations/20261205000000_table_grants.sql).
-- Run: supabase test db
--
-- Regression: the hosted project had no table grants, so a signed-in user's
-- family lookup failed with "permission denied for table members" instead of
-- RLS returning zero rows.

begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

------------------------------------------------------------------------------
-- Fixtures
--   Ana: parent in family A. Noa: signed in, no membership row.
------------------------------------------------------------------------------

insert into auth.users (id, email, email_confirmed_at) values
  ('11111111-1111-4111-8111-0000000000f1', 'ana-grants@example.test', now()),
  ('11111111-1111-4111-8111-0000000000f2', 'noa-grants@example.test', now());

insert into families (id, name, timezone) values
  ('22222222-2222-4222-8222-0000000000fa', 'Family A', 'UTC');

insert into members (id, family_id, user_id, display_name, role, birthdate) values
  ('33333333-3333-4333-8333-0000000000f1', '22222222-2222-4222-8222-0000000000fa', '11111111-1111-4111-8111-0000000000f1', 'Ana', 'parent', null);

------------------------------------------------------------------------------
-- Signed in, no membership row: reads succeed and return nothing
------------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-0000000000f2","role":"authenticated"}', true);
set local role authenticated;

select lives_ok($$ select * from members $$,
  'a signed-in user with no membership can query members without a permission error');
select is((select count(*)::int from members), 0,
  'a signed-in user with no membership sees zero rows in members');
select is(
  (select count(*)::int from members m join families f on f.id = m.family_id
    where m.user_id = '11111111-1111-4111-8111-0000000000f2'),
  0, 'the app''s family lookup (members -> families) returns no row, not an error');
select is((select count(*)::int from families), 0,
  'a signed-in user with no membership sees zero families');

reset role;

------------------------------------------------------------------------------
-- A member still sees their own family
------------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-0000000000f1","role":"authenticated"}', true);
set local role authenticated;

select is(
  (select f.name from members m join families f on f.id = m.family_id
    where m.user_id = '11111111-1111-4111-8111-0000000000f1'),
  'Family A', 'a member''s family lookup returns their family');

-- Commands with no policy are not granted, so they fail with a privilege error.
select throws_ok($$ insert into families (name, timezone) values ('Direct', 'UTC') $$,
  '42501', null, 'families can''t be inserted directly (create_family() only)');
select throws_ok($$ insert into domains (key, label) values ('x', 'X') $$,
  '42501', null, 'domains are read-only');

reset role;

------------------------------------------------------------------------------
-- Privileges match the policies. (A comma list in has_table_privilege means
-- "any of", so required privileges are checked one at a time.)
------------------------------------------------------------------------------

select ok(
  (select bool_and(has_table_privilege('authenticated', 'public.members', c))
     from unnest(array['select', 'insert', 'update', 'delete']) as c),
  'authenticated: full access to members (RLS scopes rows)');
select ok(has_table_privilege('authenticated', 'public.families', 'select')
  and has_table_privilege('authenticated', 'public.families', 'update')
  and has_table_privilege('authenticated', 'public.families', 'delete')
  and not has_table_privilege('authenticated', 'public.families', 'insert'),
  'authenticated: families select/update/delete, no insert');
select ok(has_table_privilege('authenticated', 'public.domains', 'select')
  and not has_table_privilege('authenticated', 'public.domains', 'insert,update,delete'),
  'authenticated: domains select only');
select ok(has_table_privilege('authenticated', 'public.insights', 'select')
  and not has_table_privilege('authenticated', 'public.insights', 'insert,update,delete'),
  'authenticated: insights select only');
select ok(has_table_privilege('authenticated', 'public.insight_runs', 'select')
  and not has_table_privilege('authenticated', 'public.insight_runs', 'insert,update,delete'),
  'authenticated: insight_runs select only');
select ok(has_table_privilege('authenticated', 'public.family_invites', 'select')
  and has_table_privilege('authenticated', 'public.family_invites', 'delete')
  and not has_table_privilege('authenticated', 'public.family_invites', 'insert,update'),
  'authenticated: family_invites select/delete only');

select ok(
  (select bool_and(has_table_privilege('authenticated', 'public.' || t, c))
     from unnest(array['events', 'event_attendees', 'event_domains', 'checkins', 'goals',
                       'milestones', 'family_time_windows', 'insight_feedback']) as t,
          unnest(array['select', 'insert', 'update', 'delete']) as c),
  'authenticated: full access to the remaining family-scoped tables');

select ok(
  (select not bool_or(has_table_privilege('anon', 'public.' || t, 'select,insert,update,delete'))
     from unnest(array['families', 'members', 'domains', 'events', 'event_attendees',
                       'event_domains', 'checkins', 'goals', 'milestones', 'insights',
                       'family_time_windows', 'insight_runs', 'insight_feedback',
                       'family_invites']) as t),
  'anon: no access to any app table');

select * from finish();
rollback;
