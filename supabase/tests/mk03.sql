begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
do $$
declare args jsonb; saved public.service_items;
begin
 insert into public.odometer_entries(user_id,mileage_km,occurred_at)
 values(auth.uid(),250000,'2026-12-01'),(auth.uid(),250600,'2026-12-11'),(auth.uid(),251200,'2026-12-21');
 args=jsonb_build_object('id',gen_random_uuid(),'interval_km',60000,'interval_months',0,
   'notify_before_days',7,'measurement_mode','km','title','Synthetic');
 begin
   perform public.mk_create_cycle(args,'{"mileageKm":251100,"occurredAt":"2026-12-06"}');
   raise check_violation using message='accepted invalid first replacement';
 exception when raise_exception then
   if sqlerrm <> 'Replacement outside odometer bounds' then raise; end if;
 end;
 if exists(select from public.service_items where title='Synthetic') then raise exception 'partial cycle'; end if;
 saved=public.mk_create_cycle(args,'{"mileageKm":250300,"occurredAt":"2026-12-06"}');
 begin
   update public.service_events set mileage_km=249999 where service_item_id=saved.id;
   raise check_violation;
 exception when raise_exception then
   if sqlerrm <> 'Replacement outside odometer bounds' then raise; end if;
 end;
 begin
   insert into public.service_events(user_id,service_item_id,occurred_at,mileage_km)
     values(auth.uid(),saved.id,'2026-12-06',251100);
   raise check_violation;
 exception when raise_exception then
   if sqlerrm <> 'Replacement outside odometer bounds' then raise; end if;
 end;
 insert into public.service_events(user_id,service_item_id,occurred_at,mileage_km,mileage_source)
   values(auth.uid(),saved.id,'2026-12-22',251260,'estimated');
end $$;
rollback;

begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
do $$ begin
 perform public.mk_claim_digest(auth.uid(),'tg','[]');
 raise check_violation;
exception when insufficient_privilege then null; end $$;
reset role;
set local role service_role;
do $$
declare batch jsonb := '[{"cycle":"x","stage":"due","slot":"2026-12-24"},{"cycle":"y","stage":"reading","slot":"2026-12-24"}]';
begin
 if (select count(*) from public.mk_claim_digest(auth.uid(),'tg',batch))<>2 then raise exception 'incomplete'; end if;
 if exists(select from public.mk_claim_digest(auth.uid(),'tg',batch)) then raise exception 'duplicate'; end if;
 update public.mk_delivery set state='retry',retry_at=now() where cycle='x';
 update public.mk_delivery set state='sent' where cycle='y';
 if (select count(*) from public.mk_claim_digest(auth.uid(),'tg',batch) where attempts=2 and cycle='x')<>1 then raise exception 'retry'; end if;
end $$;
rollback;
