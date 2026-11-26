-- Tests for co-parent invites (supabase/migrations/20261129000000_family_invites.sql).
-- Run: supabase test db

begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

------------------------------------------------------------------------------
-- Fixtures
--   Ana: parent in family A. Ben: confirmed email, no family yet.
--   Cara: parent in family B. Dan: email not confirmed. Eve: confirmed, no family.
------------------------------------------------------------------------------

insert into auth.users (id, email, email_confirmed_at) values
  ('11111111-1111-4111-8111-000000000001', 'ana@example.test', now()),
  ('11111111-1111-4111-8111-000000000002', 'ben@example.test', now()),
  ('11111111-1111-4111-8111-000000000003', 'cara@example.test', now()),
  ('11111111-1111-4111-8111-000000000004', 'dan@example.test', null),
  ('11111111-1111-4111-8111-000000000005', 'eve@example.test', now());

insert into families (id, name, timezone) values
  ('22222222-2222-4222-8222-00000000000a', 'The Rivera family', 'Asia/Manila'),
  ('22222222-2222-4222-8222-00000000000b', 'Family B', 'UTC');

insert into members (id, family_id, user_id, display_name, role, birthdate) values
  ('33333333-3333-4333-8333-0000000000a1', '22222222-2222-4222-8222-00000000000a', '11111111-1111-4111-8111-000000000001', 'Ana', 'parent', null),
  ('33333333-3333-4333-8333-0000000000a3', '22222222-2222-4222-8222-00000000000a', null, 'Leo', 'child', '2022-06-01'),
  ('33333333-3333-4333-8333-0000000000b1', '22222222-2222-4222-8222-00000000000b', '11111111-1111-4111-8111-000000000003', 'Cara', 'parent', null);

insert into events (id, family_id, title, starts_at, ends_at, time_type, status, created_by) values
  ('44444444-4444-4444-8444-000000000001', '22222222-2222-4222-8222-00000000000a', 'Park', '2026-11-21 09:00+08', '2026-11-21 10:00+08', 'family', 'done', '33333333-3333-4333-8333-0000000000a1');

create temp table ids (k text primary key, id uuid);
grant all on ids to authenticated;

------------------------------------------------------------------------------
-- Ana invites Ben
------------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000001","role":"authenticated"}', true);
set local role authenticated;

select lives_ok($$ insert into ids values ('ben', public.create_family_invite('22222222-2222-4222-8222-00000000000a', '  Ben@Example.TEST ')) $$,
  'a parent can invite by email');
select is((select email from family_invites where id = (select id from ids where k = 'ben')), 'ben@example.test',
  'the email is stored trimmed and lower-case');
select is(public.create_family_invite('22222222-2222-4222-8222-00000000000a', 'ben@example.test'), (select id from ids where k = 'ben'),
  'inviting the same email again renews the open invite');
select is((select count(*)::int from family_invites), 1, 'the inviting parent sees the family''s invites');

select throws_ok($$ select public.create_family_invite('22222222-2222-4222-8222-00000000000a', 'not-an-email') $$,
  '22023', null, 'an invalid email is rejected');
select throws_ok($$ select public.create_family_invite('22222222-2222-4222-8222-00000000000a', 'ana@example.test') $$,
  '22023', null, 'a parent cannot invite themselves');

select lives_ok($$ insert into ids values ('eve', public.create_family_invite('22222222-2222-4222-8222-00000000000a', 'eve@example.test')) $$,
  'a second invite can be created');
select lives_ok($$ insert into ids values ('dan', public.create_family_invite('22222222-2222-4222-8222-00000000000a', 'dan@example.test')) $$,
  'an invite for an unconfirmed address can be created');
select lives_ok($$ select public.create_family_invite('22222222-2222-4222-8222-00000000000a', 'x1@example.test') $$, 'invite 4');
select lives_ok($$ select public.create_family_invite('22222222-2222-4222-8222-00000000000a', 'x2@example.test') $$, 'invite 5');
select throws_ok($$ select public.create_family_invite('22222222-2222-4222-8222-00000000000a', 'x3@example.test') $$,
  '22023', null, 'a family can have at most 5 open invites');

reset role;

------------------------------------------------------------------------------
-- Someone else can't invite into family A, or see its invites
------------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000003","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$ select public.create_family_invite('22222222-2222-4222-8222-00000000000a', 'mallory@example.test') $$,
  '42501', null, 'a parent in another family cannot invite into this family');
select is((select count(*)::int from family_invites), 0, 'a parent in another family cannot see this family''s invites');
select is((select count(*)::int from public.my_family_invites()), 0, 'an invite is only shown to its own email');
select throws_ok(format('select public.accept_family_invite(%L, %L)', (select id from ids where k = 'ben'), 'Cara'),
  '42501', null, 'someone with a different email cannot accept the invite');
reset role;

------------------------------------------------------------------------------
-- Dan's email isn't confirmed
------------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000004","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*)::int from public.my_family_invites()), 0, 'an unconfirmed email sees no invites');
select throws_ok(format('select public.accept_family_invite(%L, %L)', (select id from ids where k = 'dan'), 'Dan'),
  '42501', null, 'an unconfirmed email cannot accept');
reset role;

------------------------------------------------------------------------------
-- Ben accepts and gets the same access as Ana
------------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000002","role":"authenticated"}', true);
set local role authenticated;

select is((select family_name from public.my_family_invites()), 'The Rivera family', 'the invitee sees the family name');
select is((select invited_by_name from public.my_family_invites()), 'Ana', 'and who invited them');
select is((select count(*)::int from families), 0, 'before accepting, the invitee cannot read the family');

select throws_ok(format('select public.accept_family_invite(%L, %L)', (select id from ids where k = 'ben'), '   '),
  '22023', null, 'a name is required to join');
select is(public.accept_family_invite((select id from ids where k = 'ben'), 'Ben'), '22222222-2222-4222-8222-00000000000a'::uuid,
  'the invitee can accept');

select is((select role from members where user_id = '11111111-1111-4111-8111-000000000002'), 'parent', 'they join as a parent');
select is((select count(*)::int from families where id = '22222222-2222-4222-8222-00000000000a'), 1, 'they can read the family');
select is((select count(*)::int from events where family_id = '22222222-2222-4222-8222-00000000000a'), 1, 'they can see the family''s activities');
select is((select count(*)::int from members where family_id = '22222222-2222-4222-8222-00000000000a'), 3, 'they can see every member');
select lives_ok($$ select public.weekly_stats('22222222-2222-4222-8222-00000000000a', '2026-11-16', '2026-11-23 00:00+08') $$,
  'they can read the weekly summary statistics');
select lives_ok($$ select public.log_activity('22222222-2222-4222-8222-00000000000a', 'Bath time', '2026-11-20', '19:00', '19:30',
  'one_on_one', 'parent_led',
  array[(select id from members where user_id = '11111111-1111-4111-8111-000000000002'), '33333333-3333-4333-8333-0000000000a3']::uuid[],
  (select id from members where user_id = '11111111-1111-4111-8111-000000000002')) $$,
  'they can log activities');
select lives_ok($$ insert into members (family_id, display_name, role, birthdate)
  values ('22222222-2222-4222-8222-00000000000a', 'Mia', 'child', '2024-05-01') $$,
  'they can add a child, like any parent');

select is((select count(*)::int from public.my_family_invites()), 0, 'an accepted invite is no longer open');
select throws_ok(format('select public.accept_family_invite(%L, %L)', (select id from ids where k = 'ben'), 'Ben'),
  '42501', null, 'an invite can only be accepted once');
reset role;

select is((select accepted_by from family_invites where id = (select id from ids where k = 'ben')),
  (select id from members where user_id = '11111111-1111-4111-8111-000000000002'), 'the invite records who accepted');

------------------------------------------------------------------------------
-- Ana: can't re-invite a member; can cancel an invite
------------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000001","role":"authenticated"}', true);
set local role authenticated;
select throws_ok($$ select public.create_family_invite('22222222-2222-4222-8222-00000000000a', 'ben@example.test') $$,
  '22023', null, 'someone already in the family cannot be invited');
select lives_ok(format('delete from family_invites where id = %L', (select id from ids where k = 'eve')),
  'a parent can cancel an invite');
reset role;

------------------------------------------------------------------------------
-- Eve: a cancelled invite is gone; an expired one can't be accepted
------------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000005","role":"authenticated"}', true);
set local role authenticated;
select is((select count(*)::int from public.my_family_invites()), 0, 'a cancelled invite is no longer shown');
reset role;

insert into family_invites (id, family_id, email, expires_at)
values ('55555555-5555-4555-8555-000000000001', '22222222-2222-4222-8222-00000000000b', 'eve@example.test', now() - interval '1 day');

set local role authenticated;
select is((select count(*)::int from public.my_family_invites()), 0, 'an expired invite is not shown');
select throws_ok($$ select public.accept_family_invite('55555555-5555-4555-8555-000000000001', 'Eve') $$,
  '42501', null, 'an expired invite cannot be accepted');
reset role;

------------------------------------------------------------------------------
-- Someone already in a family can't join a second one; declining works
------------------------------------------------------------------------------

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-000000000001","role":"authenticated"}', true);
reset role;
insert into family_invites (id, family_id, email)
values ('55555555-5555-4555-8555-000000000002', '22222222-2222-4222-8222-00000000000b', 'ana@example.test');

set local role authenticated;
select throws_ok($$ select public.accept_family_invite('55555555-5555-4555-8555-000000000002', 'Ana') $$,
  '22023', null, 'a parent already in a family cannot join another');
select lives_ok($$ select public.decline_family_invite('55555555-5555-4555-8555-000000000002') $$, 'an invite can be declined');
select is((select count(*)::int from public.my_family_invites()), 0, 'a declined invite is no longer shown');
reset role;

select * from finish();
rollback;
