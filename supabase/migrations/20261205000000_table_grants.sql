-- Table privileges for the API roles.
--
-- RLS decides WHICH rows a user can touch, but Postgres checks table
-- privileges first: without a GRANT, every query fails with "permission
-- denied for table ..." before any policy runs. The hosted project does not
-- grant public tables to anon/authenticated by default (the local CLI stack
-- does), so the grants are stated here explicitly.
--
-- Each table gets exactly the commands its policies allow. Commands with no
-- policy are left ungranted, so they fail loudly instead of matching zero
-- rows; writes that must go through a function (create_family,
-- create_family_invite, save_weekly_run, ...) stay function-only.
-- anon has no policies anywhere, so it gets nothing.
--
-- New tables need their own grants in the migration that creates them.

revoke all on
  families, members, domains, events, event_attendees, event_domains,
  checkins, goals, milestones, insights,
  family_time_windows, insight_runs, insight_feedback, family_invites
from anon, authenticated;

-- Base tables (policies in 20261123000000_rls_constraints_seed.sql).
grant select, update, delete         on families        to authenticated; -- insert via create_family()
grant select, insert, update, delete on members         to authenticated;
grant select                         on domains         to authenticated;
grant select, insert, update, delete on events          to authenticated;
grant select, insert, update, delete on event_attendees to authenticated;
grant select, insert, update, delete on event_domains   to authenticated;
grant select, insert, update, delete on checkins        to authenticated;
grant select, insert, update, delete on goals           to authenticated;
grant select, insert, update, delete on milestones      to authenticated;
grant select                         on insights        to authenticated; -- generated server-side

-- Weekly summary (20261127000000_weekly_summary.sql).
grant select, insert, update, delete on family_time_windows to authenticated;
grant select                         on insight_runs        to authenticated; -- written by save_weekly_run()
grant select, insert, update, delete on insight_feedback    to authenticated;

-- Invites (20261129000000_family_invites.sql).
grant select, delete                 on family_invites  to authenticated; -- insert via create_family_invite()
