-- Co-parent invites. A parent invites a partner by email; the partner signs in
-- with that (confirmed) email and joins the family as a parent. From then on
-- every existing policy applies to them, because access is based on
-- membership (private.my_family_ids, private.is_parent_of).
--
-- The app does not send email: the inviting parent shares a message with the
-- phone's share sheet. Security comes from the email match, not from the
-- message, so the message can be forwarded safely.
-- Tests: supabase/tests/family_invites.test.sql

create table family_invites (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references families(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email like '%_@_%._%'),
  invited_by uuid references members(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '14 days',
  accepted_at timestamptz,
  accepted_by uuid references members(id) on delete set null,
  declined_at timestamptz
);

-- At most one open invite per family and email.
create unique index family_invites_open_idx on family_invites (family_id, email)
  where accepted_at is null and declined_at is null;

alter table family_invites enable row level security;

-- Parents see and cancel their own family's invites. Invitees use the
-- functions below; they can't read the table directly.
create policy family_invites_select on family_invites for select to authenticated
  using (private.is_parent_of(family_id));
create policy family_invites_delete on family_invites for delete to authenticated
  using (private.is_parent_of(family_id));

-- The signed-in user's confirmed email, or null.
create function private.my_confirmed_email()
returns text language sql stable security definer set search_path = ''
as $$
  select lower(u.email) from auth.users u
  where u.id = auth.uid() and u.email_confirmed_at is not null
$$;

revoke all on function private.my_confirmed_email() from public;
grant execute on function private.my_confirmed_email() to authenticated;

------------------------------------------------------------------------------
-- Inviting (parents of the family)
------------------------------------------------------------------------------

-- Creates an invite, or renews the open one for the same email.
create function public.create_family_invite(p_family_id uuid, p_email text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_inviter uuid;
  v_id uuid;
begin
  if not private.is_parent_of(p_family_id) then
    raise exception 'only parents in this family can invite' using errcode = '42501';
  end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'that doesn''t look like an email address' using errcode = '22023';
  end if;
  if v_email = private.my_confirmed_email() then
    raise exception 'you can''t invite yourself' using errcode = '22023';
  end if;
  if exists (
    select 1 from public.members m join auth.users u on u.id = m.user_id
    where m.family_id = p_family_id and lower(u.email) = v_email
  ) then
    raise exception 'that person is already in your family' using errcode = '22023';
  end if;

  select m.id into v_inviter from public.members m
  where m.family_id = p_family_id and m.user_id = auth.uid();

  update public.family_invites i
  set expires_at = now() + interval '14 days', invited_by = v_inviter
  where i.family_id = p_family_id and i.email = v_email
    and i.accepted_at is null and i.declined_at is null
  returning i.id into v_id;
  if v_id is not null then
    return v_id;
  end if;

  if (select count(*) from public.family_invites i
      where i.family_id = p_family_id and i.accepted_at is null and i.declined_at is null
        and i.expires_at > now()) >= 5 then
    raise exception 'a family can have at most 5 open invites' using errcode = '22023';
  end if;

  insert into public.family_invites (family_id, email, invited_by)
  values (p_family_id, v_email, v_inviter)
  returning id into v_id;
  return v_id;
end $$;

------------------------------------------------------------------------------
-- Being invited
------------------------------------------------------------------------------

-- Open invites for the signed-in user's confirmed email.
create function public.my_family_invites()
returns table (invite_id uuid, family_name text, invited_by_name text, expires_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select i.id, f.name, m.display_name, i.expires_at
  from public.family_invites i
  join public.families f on f.id = i.family_id
  left join public.members m on m.id = i.invited_by
  where i.email = private.my_confirmed_email()
    and i.accepted_at is null and i.declined_at is null
    and i.expires_at > now()
  order by i.created_at
$$;

-- Joins the family as a parent. Returns the family id.
create function public.accept_family_invite(p_invite_id uuid, p_display_name text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  v_email text := private.my_confirmed_email();
  v_name text := btrim(coalesce(p_display_name, ''));
  v_invite public.family_invites;
  v_member uuid;
begin
  if auth.uid() is null or v_email is null then
    raise exception 'sign in with a confirmed email to accept an invite' using errcode = '42501';
  end if;

  select * into v_invite from public.family_invites i
  where i.id = p_invite_id and i.email = v_email
    and i.accepted_at is null and i.declined_at is null and i.expires_at > now()
  for update;
  if not found then
    raise exception 'this invite isn''t available' using errcode = '42501';
  end if;

  if v_name = '' or length(v_name) > 60 then
    raise exception 'please add your name (up to 60 characters)' using errcode = '22023';
  end if;
  -- The app supports one family per account.
  if exists (select 1 from public.members m where m.user_id = auth.uid()) then
    raise exception 'you''re already in a family' using errcode = '22023';
  end if;

  -- user_id = auth.uid(), which members_guard_user_id allows.
  insert into public.members (family_id, user_id, display_name, role)
  values (v_invite.family_id, auth.uid(), v_name, 'parent')
  returning id into v_member;

  update public.family_invites
  set accepted_at = now(), accepted_by = v_member
  where id = v_invite.id;

  return v_invite.family_id;
end $$;

create function public.decline_family_invite(p_invite_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  update public.family_invites i
  set declined_at = now()
  where i.id = p_invite_id and i.email = private.my_confirmed_email()
    and i.accepted_at is null and i.declined_at is null;
  if not found then
    raise exception 'this invite isn''t available' using errcode = '42501';
  end if;
end $$;

revoke all on function
  public.create_family_invite(uuid, text),
  public.my_family_invites(),
  public.accept_family_invite(uuid, text),
  public.decline_family_invite(uuid)
from public, anon;

grant execute on function
  public.create_family_invite(uuid, text),
  public.my_family_invites(),
  public.accept_family_invite(uuid, text),
  public.decline_family_invite(uuid)
to authenticated;
