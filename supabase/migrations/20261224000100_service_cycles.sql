begin;
alter table public.odometer_entries add column if not exists source text not null default 'user';
create index if not exists idx_odometer_entries_source on public.odometer_entries(source);
alter table public.service_items add column interval_months integer not null default 0
  check (interval_months between 0 and 1200);
-- Older clients still receive a positive, approximate day interval for new month plans.
-- Never rewrite the existing day intervals.
alter table public.service_items add column interval_extra_days integer check(interval_extra_days between 0 and 36500);
alter table public.service_events add column mileage_source text not null default 'manual'
  check (mileage_source in ('actual','estimated','interpolated','manual'));

-- Serialize changes for one owner. This also protects concurrent inserts on an empty history.
create or replace function public.enforce_odometer_monotonic()
returns trigger language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text,0));
  if new.occurred_at > clock_timestamp() + interval '1 minute' or new.mileage_km < 0 then
    raise exception 'Invalid reading';
  end if;
  if exists (select 1 from public.odometer_entries where user_id = new.user_id and id <> new.id
     and (mileage_km > new.mileage_km or occurred_at >= new.occurred_at)) then
    raise exception 'Mileage must be greater than previous odometer value or equal at a later instant';
  end if;
  return new;
end $$;
create trigger mk_latest_reading before update of mileage_km, occurred_at on public.odometer_entries
for each row execute function public.enforce_odometer_monotonic();

create or replace function public.milekeeper_enforce_service_event_mileage_not_future()
returns trigger language plpgsql set search_path = '' as $$
declare latest integer;
begin
  if current_user='authenticated' and auth.uid() <> new.user_id then raise insufficient_privilege; end if;
  select max(mileage_km) into latest from public.odometer_entries where user_id = new.user_id;
  if latest is null then raise exception 'Сначала добавьте пробег (одометр).'; end if;
  if new.mileage_km < 0 or new.occurred_at > clock_timestamp() + interval '1 minute'
    or (new.mileage_km > latest and exists (select from public.odometer_entries
      where user_id = new.user_id and occurred_at >= new.occurred_at)) then
    raise exception 'Invalid replacement';
  end if;
  return new;
end $$;
create trigger mk_event_update before update of mileage_km, occurred_at on public.service_events
for each row execute function public.milekeeper_enforce_service_event_mileage_not_future();

-- A retry returns the original item. Both inserts use the caller's RLS context.
create function public.mk_create_cycle(item jsonb, replacement jsonb)
returns public.service_items language plpgsql security invoker set search_path = '' as $$
declare result public.service_items;
begin
  insert into public.service_items(id,user_id,title,interval_km,interval_days,interval_months,interval_extra_days,
    notify_before_days,notify_before_km,measurement_mode,note)
  values ((item->>'id')::uuid,auth.uid(),item->>'title',(item->>'interval_km')::integer,
    (item->>'interval_days')::integer,(item->>'interval_months')::integer,(item->>'interval_extra_days')::integer,(item->>'notify_before_days')::integer,
    (item->>'notify_before_km')::integer,item->>'measurement_mode',item->>'note')
  on conflict do nothing returning * into result;
  if not found then
    select * into strict result from public.service_items where id=(item->>'id')::uuid and user_id=auth.uid();
  else
    insert into public.service_events(user_id,service_item_id,occurred_at,mileage_km,mileage_source,note)
    values(auth.uid(),result.id,(replacement->>'occurredAt')::timestamptz,(replacement->>'mileageKm')::integer,
      coalesce(replacement->>'mileageSource','manual'),replacement->>'note');
  end if;
  return result;
end $$;
revoke all on function public.mk_create_cycle(jsonb,jsonb) from public,anon;
grant execute on function public.mk_create_cycle(jsonb,jsonb) to authenticated;
commit;
