-- Row Level Security, integrity constraints, indexes, and domain seed data.
-- Applies on top of 20261122000000_base_schema.sql.
--
-- Access model: a signed-in user can see and edit data for families they
-- belong to (members.user_id = auth.uid()). Children have no accounts.
-- Only parents can manage member profiles. Private events are visible only
-- to their creator. Insights are read-only for clients (written server-side).

------------------------------------------------------------------------------
-- 1. Constraints
------------------------------------------------------------------------------

alter table members
  add constraint members_child_no_account check (role <> 'child' or user_id is null),
  add constraint members_child_birthdate  check (role <> 'child' or birthdate is not null),
  add constraint members_family_user_unique unique (family_id, user_id);

update events set is_private = false where is_private is null;
alter table events
  alter column is_private set not null,
  add constraint events_time_order check (ends_at > starts_at),
  add constraint events_external_id_unique unique (family_id, external_id);

alter table checkins
  add constraint checkins_event_member_unique unique (event_id, member_id);

------------------------------------------------------------------------------
-- 2. Indexes
------------------------------------------------------------------------------

create index members_user_id_idx         on members (user_id);
create index members_family_id_idx       on members (family_id);
create index events_family_starts_idx    on events (family_id, starts_at);
create index event_attendees_member_idx  on event_attendees (member_id);
create index event_domains_child_idx     on event_domains (child_id);
create index checkins_event_idx          on checkins (event_id);
create index goals_family_idx            on goals (family_id);
create index milestones_child_date_idx   on milestones (child_id, occurred_on);
create index insights_family_week_idx    on insights (family_id, week_start);

------------------------------------------------------------------------------
-- 3. Seed development domains
------------------------------------------------------------------------------

insert into domains (key, label) values
  ('physical',           'Physical'),
  ('language',           'Language'),
  ('social_emotional',   'Social & Emotional'),
  ('cognitive_creative', 'Cognitive & Creative'),
  ('independence',       'Independence')
on conflict (key) do nothing;

------------------------------------------------------------------------------
-- 4. Helper functions (private schema: not exposed through the API)
------------------------------------------------------------------------------

create schema if not exists private;
grant usage on schema private to authenticated;

-- security definer so policies on `members` can call these without recursion.
create function private.my_family_ids()
returns setof uuid language sql stable security definer set search_path = ''
as $$ select family_id from public.members where user_id = auth.uid() $$;

create function private.my_member_ids()
returns setof uuid language sql stable security definer set search_path = ''
as $$ select id from public.members where user_id = auth.uid() $$;

create function private.is_parent_of(fid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.members
    where family_id = fid and user_id = auth.uid() and role = 'parent'
  )
$$;

revoke all on function private.my_family_ids(), private.my_member_ids(),
  private.is_parent_of(uuid) from public;
grant execute on function private.my_family_ids(), private.my_member_ids(),
  private.is_parent_of(uuid) to authenticated;

------------------------------------------------------------------------------
-- 5. Cross-row integrity triggers
------------------------------------------------------------------------------
-- These run as the calling user, so a member they can't see (another family)
-- also fails the check.

-- A member referenced as a child must be a child of the given family.
create function private.assert_child_of(child uuid, fid uuid)
returns void language plpgsql set search_path = ''
as $$
begin
  if child is not null and not exists (
    select 1 from public.members m
    where m.id = child and m.role = 'child' and (fid is null or m.family_id = fid)
  ) then
    raise exception 'member % is not a child in this family', child
      using errcode = 'check_violation';
  end if;
end $$;

-- A member must belong to the given family.
create function private.assert_member_of(mid uuid, fid uuid)
returns void language plpgsql set search_path = ''
as $$
begin
  if mid is not null and not exists (
    select 1 from public.members m where m.id = mid and m.family_id = fid
  ) then
    raise exception 'member % is not in this family', mid
      using errcode = 'check_violation';
  end if;
end $$;

create function private.event_family(eid uuid)
returns uuid language sql stable set search_path = ''
as $$ select family_id from public.events where id = eid $$;

grant execute on function private.assert_child_of(uuid, uuid),
  private.assert_member_of(uuid, uuid), private.event_family(uuid) to authenticated;

-- members: user_id can only be set to yourself (on insert) and can't be
-- reassigned to someone else later. Linking another adult's account needs a
-- dedicated invitation flow. Skipped in trusted server contexts (no auth.uid()).
create function private.members_guard_user_id()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' and new.user_id is not null and new.user_id <> auth.uid() then
    raise exception 'cannot link another user''s account to a member'
      using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'UPDATE' and new.user_id is distinct from old.user_id
     and new.user_id is not null then
    raise exception 'cannot reassign a member''s account'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;

create trigger members_guard_user_id
  before insert or update of user_id on members
  for each row execute function private.members_guard_user_id();

-- events: created_by can't be changed after creation.
create function private.events_keep_creator()
returns trigger language plpgsql set search_path = ''
as $$ begin new.created_by := old.created_by; return new; end $$;

create trigger events_keep_creator
  before update on events
  for each row execute function private.events_keep_creator();

create function private.event_attendees_check()
returns trigger language plpgsql set search_path = ''
as $$
begin
  perform private.assert_member_of(new.member_id, private.event_family(new.event_id));
  return new;
end $$;

create trigger event_attendees_check
  before insert or update on event_attendees
  for each row execute function private.event_attendees_check();

create function private.event_domains_check()
returns trigger language plpgsql set search_path = ''
as $$
begin
  perform private.assert_child_of(new.child_id, private.event_family(new.event_id));
  return new;
end $$;

create trigger event_domains_check
  before insert or update on event_domains
  for each row execute function private.event_domains_check();

create function private.checkins_check()
returns trigger language plpgsql set search_path = ''
as $$
begin
  perform private.assert_member_of(new.member_id, private.event_family(new.event_id));
  return new;
end $$;

create trigger checkins_check
  before insert or update on checkins
  for each row execute function private.checkins_check();

create function private.goals_check()
returns trigger language plpgsql set search_path = ''
as $$
begin
  perform private.assert_member_of(new.owner_member_id, new.family_id);
  perform private.assert_child_of(new.child_id, new.family_id);
  return new;
end $$;

create trigger goals_check
  before insert or update on goals
  for each row execute function private.goals_check();

create function private.milestones_check()
returns trigger language plpgsql set search_path = ''
as $$
begin
  perform private.assert_child_of(new.child_id, null);
  return new;
end $$;

create trigger milestones_check
  before insert or update on milestones
  for each row execute function private.milestones_check();

------------------------------------------------------------------------------
-- 6. Onboarding RPC
------------------------------------------------------------------------------
-- Creates a family and adds the caller as its first parent. Needed because
-- RLS only lets existing members touch a family.

create function public.create_family(
  family_name text,
  parent_display_name text,
  family_timezone text default 'UTC'
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  fid uuid;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = 'insufficient_privilege';
  end if;
  insert into public.families (name, timezone)
    values (family_name, family_timezone) returning id into fid;
  insert into public.members (family_id, user_id, display_name, role)
    values (fid, auth.uid(), parent_display_name, 'parent');
  return fid;
end $$;

revoke all on function public.create_family(text, text, text) from public, anon;
grant execute on function public.create_family(text, text, text) to authenticated;

------------------------------------------------------------------------------
-- 7. Row Level Security
------------------------------------------------------------------------------

alter table families        enable row level security;
alter table members         enable row level security;
alter table domains         enable row level security;
alter table events          enable row level security;
alter table event_attendees enable row level security;
alter table event_domains   enable row level security;
alter table checkins        enable row level security;
alter table goals           enable row level security;
alter table milestones      enable row level security;
alter table insights        enable row level security;

-- families: members read; parents update/delete. Create via create_family().
create policy families_select on families for select to authenticated
  using (id in (select private.my_family_ids()));
create policy families_update on families for update to authenticated
  using (private.is_parent_of(id)) with check (private.is_parent_of(id));
create policy families_delete on families for delete to authenticated
  using (private.is_parent_of(id));

-- members: family reads; parents manage profiles.
create policy members_select on members for select to authenticated
  using (family_id in (select private.my_family_ids()));
create policy members_insert on members for insert to authenticated
  with check (private.is_parent_of(family_id));
create policy members_update on members for update to authenticated
  using (private.is_parent_of(family_id)) with check (private.is_parent_of(family_id));
create policy members_delete on members for delete to authenticated
  using (private.is_parent_of(family_id));

-- domains: read-only lookup.
create policy domains_select on domains for select to authenticated using (true);

-- events: family-scoped; private events only visible/editable by creator.
create policy events_select on events for select to authenticated
  using (
    family_id in (select private.my_family_ids())
    and (not is_private or created_by in (select private.my_member_ids()))
  );
create policy events_insert on events for insert to authenticated
  with check (
    family_id in (select private.my_family_ids())
    and created_by in (select private.my_member_ids())
  );
create policy events_update on events for update to authenticated
  using (
    family_id in (select private.my_family_ids())
    and (not is_private or created_by in (select private.my_member_ids()))
  )
  with check (
    family_id in (select private.my_family_ids())
    and (not is_private or created_by in (select private.my_member_ids()))
  );
create policy events_delete on events for delete to authenticated
  using (
    family_id in (select private.my_family_ids())
    and (not is_private or created_by in (select private.my_member_ids()))
  );

-- Event child tables: access follows the parent event (the subquery is itself
-- filtered by events RLS, so private events stay hidden).
create policy event_attendees_all on event_attendees for all to authenticated
  using (exists (select 1 from events e where e.id = event_id))
  with check (exists (select 1 from events e where e.id = event_id));

create policy event_domains_all on event_domains for all to authenticated
  using (exists (select 1 from events e where e.id = event_id))
  with check (exists (select 1 from events e where e.id = event_id));

create policy checkins_all on checkins for all to authenticated
  using (exists (select 1 from events e where e.id = event_id))
  with check (exists (select 1 from events e where e.id = event_id));

-- goals: family-scoped.
create policy goals_all on goals for all to authenticated
  using (family_id in (select private.my_family_ids()))
  with check (family_id in (select private.my_family_ids()));

-- milestones: scoped through the child's family.
create policy milestones_all on milestones for all to authenticated
  using (child_id in (
    select id from members where family_id in (select private.my_family_ids())))
  with check (child_id in (
    select id from members where family_id in (select private.my_family_ids())));

-- insights: read-only for clients; generated server-side.
create policy insights_select on insights for select to authenticated
  using (family_id in (select private.my_family_ids()));
