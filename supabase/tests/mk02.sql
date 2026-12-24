begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
do $$
declare first public.service_items; again public.service_items; args jsonb;
begin
 insert into public.odometer_entries(user_id,mileage_km,occurred_at) values(auth.uid(),1000,'2026-01-08');
 if (select count(*) from public.odometer_entries where mileage_km=1000 and source='user')<>2 then raise exception 'standstill'; end if;
 begin
  insert into public.odometer_entries(user_id,mileage_km,occurred_at) values(auth.uid(),999,'2026-01-09');
  raise check_violation;
 exception when raise_exception then null; end;
 args=jsonb_build_object('id',gen_random_uuid(),'interval_km',10000,'interval_months',60,'interval_extra_days',0,
    'interval_days',1800,'notify_before_days',7,'measurement_mode','calendar','title','Fictional');
 begin
  perform public.mk_create_cycle(args,'{"mileageKm":-1,"occurredAt":"2026-01-01"}');
  raise check_violation;
 exception when raise_exception then null; end;
 if exists(select from public.service_items where title='Fictional') then raise exception 'partial write'; end if;
 first=public.mk_create_cycle(args,'{"mileageKm":990,"occurredAt":"2026-01-01","mileageSource":"estimated"}');
 again=public.mk_create_cycle(args,'{"mileageKm":990,"occurredAt":"2026-01-01"}');
 if again.id<>first.id or (select count(*) from public.service_events where service_item_id=first.id)<>1 then raise exception 'duplicate'; end if;
 update public.service_events set mileage_km=995, note='edit' where service_item_id=first.id;
 delete from public.service_events where service_item_id=first.id and note='edit';
 if not found then raise exception 'edit/delete'; end if;
 insert into public.mk_preferences(user_id) values(auth.uid());
 begin
  perform * from public.mk_telegram;
  raise check_violation;
 exception when insufficient_privilege then null; end;
 begin
  perform public.mk_claim(auth.uid(),'tg','x','due',current_date);
  raise check_violation;
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
do $$ begin
 if exists(select from public.mk_preferences) then raise exception 'foreign settings'; end if;
 if exists(select from public.service_items where title='Fictional') then raise exception 'foreign item'; end if;
end $$;
reset role;
set local role service_role;
do $$ begin
 if not public.mk_claim(auth.uid(),'tg','x','due',current_date) then raise exception 'claim'; end if;
 if public.mk_claim(auth.uid(),'tg','x','due',current_date) then raise exception 'duplicate job'; end if;
end $$;
rollback;
