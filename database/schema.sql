create table if not exists public.santa_events (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 72),
  invite_code text not null unique,
  status text not null default 'open' check (status in ('open', 'drawn')),
  budget numeric(8, 2) check (budget is null or budget between 1 and 10000),
  exchange_date date,
  organizer_id uuid,
  created_at timestamptz not null default now()
);

create table if not exists public.santa_participants (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.santa_events(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 48),
  token_hash text not null,
  is_organizer boolean not null default false,
  created_at timestamptz not null default now(),
  unique (event_id, id),
  unique (event_id, token_hash)
);

alter table public.santa_events
  drop constraint if exists santa_events_organizer_id_fkey;
alter table public.santa_events
  add constraint santa_events_organizer_id_fkey
  foreign key (id, organizer_id)
  references public.santa_participants(event_id, id)
  on delete cascade;

create table if not exists public.santa_wishlist_items (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null,
  participant_id uuid not null,
  title text not null check (char_length(title) between 1 and 160),
  claimed_by uuid references public.santa_participants(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (event_id, participant_id)
    references public.santa_participants(event_id, id) on delete cascade
);

create table if not exists public.santa_assignments (
  event_id uuid not null references public.santa_events(id) on delete cascade,
  giver_id uuid not null,
  recipient_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (event_id, giver_id, recipient_id),
  check (giver_id <> recipient_id),
  foreign key (event_id, giver_id)
    references public.santa_participants(event_id, id) on delete cascade,
  foreign key (event_id, recipient_id)
    references public.santa_participants(event_id, id) on delete cascade
);

create index if not exists santa_participants_event_id_idx
  on public.santa_participants(event_id, created_at);
create index if not exists santa_wishlist_owner_idx
  on public.santa_wishlist_items(event_id, participant_id, created_at);
create index if not exists santa_assignments_giver_idx
  on public.santa_assignments(event_id, giver_id);

create or replace function public.join_secret_santa(
  p_event_id uuid,
  p_name text,
  p_token_hash text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_participant_id uuid;
begin
  perform 1
  from public.santa_events
  where id = p_event_id and status = 'open'
  for update;

  if not found then
    if exists (
      select 1 from public.santa_events
      where id = p_event_id and status = 'drawn'
    ) then
      raise exception 'event already drawn';
    end if;
    raise exception 'event not found';
  end if;

  select count(*) into v_count
  from public.santa_participants
  where event_id = p_event_id;

  if v_count >= 100 then
    raise exception 'event full';
  end if;

  insert into public.santa_participants(event_id, name, token_hash)
  values (p_event_id, p_name, p_token_hash)
  returning id into v_participant_id;

  return v_participant_id;
end;
$$;

alter table public.santa_events enable row level security;
alter table public.santa_participants enable row level security;
alter table public.santa_wishlist_items enable row level security;
alter table public.santa_assignments enable row level security;

revoke all on public.santa_events, public.santa_participants,
  public.santa_wishlist_items, public.santa_assignments
  from anon, authenticated;
grant select, insert, update, delete on public.santa_events,
  public.santa_participants, public.santa_wishlist_items,
  public.santa_assignments to service_role;

create or replace function public.draw_secret_santa(
  p_event_id uuid,
  p_organizer_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_organizer_id uuid;
  v_count integer;
begin
  select organizer_id into v_organizer_id
  from public.santa_events
  where id = p_event_id and status = 'open'
  for update;

  if not found or v_organizer_id is distinct from p_organizer_id then
    raise exception 'event not found or organizer access denied';
  end if;

  select count(*) into v_count
  from public.santa_participants
  where event_id = p_event_id;

  if v_count < 3 then
    raise exception 'at least three people are required';
  end if;

  with shuffled as (
    select id, row_number() over (order by gen_random_uuid()) - 1 as position
    from public.santa_participants
    where event_id = p_event_id
  ),
  assignments as (
    select giver.id as giver_id, recipient.id as recipient_id
    from shuffled as giver
    join shuffled as recipient
      on recipient.position = (giver.position + 1) % v_count
      or recipient.position = (giver.position + 2) % v_count
  )
  insert into public.santa_assignments(event_id, giver_id, recipient_id)
  select p_event_id, giver_id, recipient_id from assignments;

  update public.santa_events set status = 'drawn' where id = p_event_id;
end;
$$;

create or replace function public.set_santa_claim(
  p_event_id uuid,
  p_participant_id uuid,
  p_item_id uuid,
  p_claim boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from public.santa_assignments as a
    join public.santa_wishlist_items as w
      on w.event_id = a.event_id and w.participant_id = a.recipient_id
    where a.event_id = p_event_id
      and a.giver_id = p_participant_id
      and w.id = p_item_id
  ) then
    return false;
  end if;

  if p_claim then
    update public.santa_wishlist_items
    set claimed_by = p_participant_id
    where id = p_item_id
      and event_id = p_event_id
      and (claimed_by is null or claimed_by = p_participant_id);
  else
    update public.santa_wishlist_items
    set claimed_by = null
    where id = p_item_id
      and event_id = p_event_id
      and claimed_by = p_participant_id;
  end if;

  return found;
end;
$$;

revoke all on function public.draw_secret_santa(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.draw_secret_santa(uuid, uuid) to service_role;
revoke all on function public.join_secret_santa(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.join_secret_santa(uuid, text, text) to service_role;
revoke all on function public.set_santa_claim(uuid, uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.set_santa_claim(uuid, uuid, uuid, boolean)
  to service_role;

-- Serialize roster and wishlist changes with the draw.
create or replace function public.remove_santa_guest(p_event_id uuid, p_host uuid, p_guest uuid)
returns boolean language plpgsql security invoker set search_path = ''
as $$
begin
  perform 1 from public.santa_events
    where id = p_event_id and status = 'open' and organizer_id = p_host and organizer_id <> p_guest
    for update;
  if not found then return false; end if;
  delete from public.santa_participants
    where event_id = p_event_id and id = p_guest and not is_organizer;
  return found;
end;
$$;

create or replace function public.edit_santa_idea(p_event_id uuid, p_owner uuid, p_item uuid, p_title text)
returns boolean language plpgsql security invoker set search_path = ''
as $$
begin
  perform 1 from public.santa_events where id = p_event_id and status = 'open' for update;
  if not found then return false; end if;
  update public.santa_wishlist_items set title = p_title
    where event_id = p_event_id and participant_id = p_owner and id = p_item
      and claimed_by is null and not exists (
        select 1 from public.santa_wishlist_items
        where event_id = p_event_id and participant_id = p_owner
          and id <> p_item and lower(title) = lower(p_title)
      );
  return found;
end;
$$;

revoke all on function public.remove_santa_guest(uuid, uuid, uuid),
  public.edit_santa_idea(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.remove_santa_guest(uuid, uuid, uuid),
  public.edit_santa_idea(uuid, uuid, uuid, text) to service_role;
