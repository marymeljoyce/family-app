\# Family Time \& Development Tracker

Mobile app for parents of young kids (ages 0-8). It tracks child activities by

development domain, parent involvement, quality time, and work-life balance,

and flags gaps weekly.



Stack: React Native (Expo), Supabase (Postgres, auth, realtime).

Rules:

\- Children have no accounts; profiles are parent-managed.

\- Keep secrets in .env; never use the Supabase service-role key in app code.

\- Tone is non-judgmental: gaps are "opportunities".

\- The schema is in schema.sql (base tables) plus supabase/migrations/ (applied in order on top: RLS, constraints, seed data).



