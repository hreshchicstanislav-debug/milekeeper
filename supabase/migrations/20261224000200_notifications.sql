begin;
create table public.mk_preferences(
  user_id uuid primary key references auth.users on delete cascade,
  locale text not null default 'ru' check(locale in ('ru','en')),
  zone text not null default 'Asia/Almaty',
  send_at time not null default '10:00',
  mileage_days integer not null default 7 check(mileage_days between 1 and 365),
  repeat_days integer not null default 7 check(repeat_days between 1 and 365),
  overdue_days integer not null default 7 check(overdue_days between 1 and 365),
  warn boolean not null default true,
  due boolean not null default true
);
create table public.mk_telegram(
  user_id uuid primary key references auth.users on delete cascade,
  chat_id bigint unique, pending_id bigint, pending_name text, token_hash text unique,
  expires timestamptz, update_id bigint unique, confirmed boolean not null default false
);
create table public.mk_devices(
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade,
  endpoint text unique not null, keys jsonb not null
);
create index mk_devices_owner on public.mk_devices(user_id);
create table public.mk_delivery(
  user_id uuid not null references auth.users on delete cascade,
  target text not null, cycle text not null, stage text not null, slot date not null,
  state text not null default 'sending' check(state in ('sending','sent','retry','unknown','failed','cancelled')),
  attempts int not null default 1, retry_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key(user_id,target,cycle,stage,slot)
);
alter table public.mk_preferences enable row level security;
alter table public.mk_devices enable row level security;
alter table public.mk_telegram enable row level security;
alter table public.mk_delivery enable row level security;
revoke all on public.mk_preferences,public.mk_devices,public.mk_telegram,public.mk_delivery from anon,authenticated,public;
grant select,insert,update on public.mk_preferences to authenticated;
create policy own_preferences on public.mk_preferences for all to authenticated
using (auth.uid()=user_id) with check(auth.uid()=user_id);
grant all on public.mk_preferences,public.mk_devices,public.mk_telegram,public.mk_delivery to service_role;

-- Only a definite provider rejection can re-enter the queue. A lost response
-- remains ambiguous, including a worker dying while a send is in progress.
create function public.mk_claim(owner_id uuid, dest text, event_key text, phase text, day_key date)
returns boolean language sql security invoker set search_path='' as $$
  with claimed as (
    insert into public.mk_delivery as d(user_id,target,cycle,stage,slot)
    values(owner_id,dest,event_key,phase,day_key)
    on conflict(user_id,target,cycle,stage,slot) do update
    set state='sending',attempts=d.attempts+1,updated_at=now()
    where d.state='retry' and d.retry_at<=now() and d.attempts<4
    returning 1
  ) select exists(select from claimed)
$$;
revoke all on function public.mk_claim(uuid,text,text,text,date) from public,anon,authenticated;
grant execute on function public.mk_claim(uuid,text,text,text,date) to service_role;
commit;
