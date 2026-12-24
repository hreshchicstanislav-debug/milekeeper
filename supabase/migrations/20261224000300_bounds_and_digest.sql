begin;
-- Existing inserts, edits and mk_create_cycle already use this trigger.
-- Leave historical rows (including legacy conflicts) and note-only edits alone.
create or replace function public.milekeeper_enforce_service_event_mileage_not_future()
returns trigger language plpgsql set search_path = '' as $$
declare lo integer; hi integer;
begin
  if current_user='authenticated' and auth.uid() is distinct from new.user_id then raise insufficient_privilege; end if;
  if tg_op='UPDATE' and (new.user_id,new.occurred_at,new.mileage_km) =
      (old.user_id,old.occurred_at,old.mileage_km) then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.user_id::text,0));
  select mileage_km into lo from public.odometer_entries
    where user_id=new.user_id and occurred_at<=new.occurred_at order by occurred_at desc limit 1;
  select mileage_km into hi from public.odometer_entries
    where user_id=new.user_id and occurred_at>=new.occurred_at order by occurred_at limit 1;
  if lo is null and hi is null then raise exception 'Сначала добавьте пробег (одометр).'; end if;
  if new.mileage_km<0 or new.occurred_at>clock_timestamp()+interval '1 minute'
    or new.mileage_km<lo or new.mileage_km>hi then
    raise exception 'Replacement outside odometer bounds';
  end if;
  return new;
end $$;

-- Serialize the selection of a digest. Keep the old PK and mk_claim contract.
create function public.mk_claim_digest(owner_id uuid, dest text, candidates jsonb)
returns table(cycle text,stage text,slot date,attempts int)
language plpgsql security invoker set search_path='' as $$
declare candidate record; claimed int := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended(owner_id::text || '/' || dest,1));
  if exists(select from public.mk_delivery d where d.user_id=owner_id and d.target=dest
            and d.cycle<>'test' and d.state='sending') then return; end if;
  for candidate in select * from jsonb_to_recordset(candidates) as x(cycle text,stage text,slot date)
  loop
    if public.mk_claim(owner_id,dest,candidate.cycle,candidate.stage,candidate.slot) then
      return query select d.cycle,d.stage,d.slot,d.attempts from public.mk_delivery d
        where d.user_id=owner_id and d.target=dest and d.cycle=candidate.cycle
          and d.stage=candidate.stage and d.slot=candidate.slot;
      claimed := claimed+1;
      exit when claimed=5;
    end if;
  end loop;
end $$;
revoke all on function public.mk_claim_digest(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.mk_claim_digest(uuid,text,jsonb) to service_role;
commit;
