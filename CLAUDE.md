\# Family Time \& Development Tracker

Mobile app for parents of young kids (ages 0-8). It tracks child activities by

development domain, parent involvement, quality time, and work-life balance,

and flags gaps weekly.



Stack: React Native (Expo), Supabase (Postgres, auth, realtime).

Rules:

\- Children have no accounts; profiles are parent-managed.

\- Keep secrets in .env; never use the Supabase service-role key in app code.

\- Tone is non-judgmental: gaps are "opportunities".

\- The schema is entirely in supabase/migrations/, applied in filename order: 20261122000000_base_schema.sql (base tables) first, then RLS, constraints and seed data, then feature migrations. Change the schema by adding a new migration, not by editing an applied one.

\- New tables need explicit GRANTs to `authenticated` (matching their RLS policies) in the migration that creates them: the hosted project doesn't grant public tables by default, though the local CLI stack does.

\- Every UPDATE/DELETE, including inside functions, needs a WHERE clause (`where true` for all rows): the hosted project loads pg_safeupdate for API sessions and rejects them otherwise.

\- Database tests are pgTAP files in supabase/tests/ (run with `supabase test db`); CI runs them along with the Deno tests.



