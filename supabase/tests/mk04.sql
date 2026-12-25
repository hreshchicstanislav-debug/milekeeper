begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
do $$
declare saved public.service_items; e public.service_events;
begin
  insert into public.odometer_entries(user_id,mileage_km,occurred_at) values(auth.uid(),250000,'2026-12-22 12:00+05');
  saved=public.mk_create_cycle(jsonb_build_object('id',gen_random_uuid(),'interval_km',60000,'interval_months',0,
    'notify_before_days',7,'measurement_mode','km','title','Belt'),
    '{"mileageKm":250180,"occurredAt":"2026-12-23T12:00+05:00","mileageSource":"estimated","note":"roller"}');
  insert into public.odometer_entries(user_id,mileage_km,occurred_at) values(auth.uid(),250100,'2026-12-24 12:00+05');
  select * into strict e from public.service_events where service_item_id=saved.id;
  if e.mileage_km<>250180 then raise exception 'rewrote estimate'; end if;
  update public.service_events set mileage_km=250050,mileage_source='interpolated'
    where id=e.id and user_id=auth.uid() and mileage_km=e.mileage_km and mileage_source=e.mileage_source;
  if not found then raise exception 'correction rejected'; end if;
  update public.service_events set mileage_km=250060 where id=e.id and mileage_km=e.mileage_km;
  if found then raise exception 'stale write'; end if;
  if (select count(*) from public.service_events where service_item_id=saved.id)<>1 or not exists(
    select from public.service_events where id=e.id and occurred_at=e.occurred_at and note='roller'
    and mileage_km=250050 and mileage_source='interpolated') then raise exception 'lost event'; end if;
end $$;
reset role;
set local role service_role;
do $$
declare batch jsonb; dest text;
begin
  foreach dest in array array['tg','push'] loop
    batch='[{"cycle":"a","stage":"reading","slot":"2026-12-08"},{"cycle":"b","stage":"late","slot":"2026-12-08"}]';
    if (select count(*) from public.mk_claim_digest(auth.uid(),dest,batch))<>2 then raise exception 'first'; end if;
    update public.mk_delivery set state='unknown' where target=dest;
    if exists(select from public.mk_claim_digest(auth.uid(),dest,batch)) then raise exception 'duplicate'; end if;
    batch=replace(batch::text,'12-08','12-15')::jsonb;
    if (select count(*) from public.mk_claim_digest(auth.uid(),dest,batch))<>2 then raise exception 'blocked'; end if;
    if exists(select from public.mk_claim_digest(auth.uid(),dest,batch)) then raise exception 'double claim'; end if;
    if (select count(*) from public.mk_delivery where target=dest and state='unknown')<>2 then raise exception 'lost history'; end if;
  end loop;
end $$;
rollback;
