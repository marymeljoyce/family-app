-- Regression: the weekly summary functions must run under pg_safeupdate.
-- Run: supabase test db
--
-- Hosted Supabase loads pg_safeupdate for API (PostgREST) sessions, so any
-- UPDATE/DELETE without a WHERE clause fails with 21000, even inside a
-- function. pgTAP runs over psql without it, so load it here to match.
-- (Fixed in 20261208000000_weekly_compute_safeupdate.sql.)

begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

-- The test role isn't a superuser, so it may only load libraries from
-- $libdir/plugins. Try both; if neither is allowed, the checks below are
-- skipped (and say so) instead of passing without the guard.
create temp table safeupdate_loaded (ok boolean) on commit drop;
do $$
begin
  begin
    load 'safeupdate';
  exception when others then
    begin
      load '$libdir/plugins/safeupdate';
    exception when others then
      raise notice 'safeupdate could not be loaded: %', sqlerrm;
      insert into pg_temp.safeupdate_loaded values (false);
      return;
    end;
  end;
  insert into pg_temp.safeupdate_loaded values (true);
end $$;
grant select on safeupdate_loaded to authenticated;

create temp table probe (n int) on commit drop;
insert into probe values (0);
select case when (select ok from safeupdate_loaded)
  then throws_ok($$ update pg_temp.probe set n = 1 $$, '21000', null, 'sanity: safeupdate is active in this session')
  else skip('safeupdate library not loadable by the test role', 1) end;

------------------------------------------------------------------------------
-- Fixtures: a new family (parent + child), no events yet, as right after
-- creating a family.
------------------------------------------------------------------------------

insert into auth.users (id, email, email_confirmed_at) values
  ('11111111-1111-4111-8111-0000000000e1', 'safeupdate@example.test', now());

insert into families (id, name, timezone) values
  ('22222222-2222-4222-8222-0000000000ea', 'New family', 'Asia/Manila');

insert into members (id, family_id, user_id, display_name, role, birthdate) values
  ('33333333-3333-4333-8333-0000000000e1', '22222222-2222-4222-8222-0000000000ea', '11111111-1111-4111-8111-0000000000e1', 'Sam', 'parent', null),
  ('33333333-3333-4333-8333-0000000000e2', '22222222-2222-4222-8222-0000000000ea', null, 'Mia', 'child', '2022-03-01');

select set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-0000000000e1","role":"authenticated"}', true);
set local role authenticated;

-- Run either way (without the guard this still checks a new family works).
select lives_ok($$ select public.weekly_stats('22222222-2222-4222-8222-0000000000ea') $$,
  'weekly_stats runs for a new family with no events (under safeupdate when loadable)');
select lives_ok($$ select public.weekly_opportunities_rules('22222222-2222-4222-8222-0000000000ea') $$,
  'weekly_opportunities_rules runs for a new family with no events (under safeupdate when loadable)');

reset role;

select * from finish();
rollback;
