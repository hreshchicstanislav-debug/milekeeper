-- Optional operator step after production promotion. Configure Vault separately.
-- Only one named job is changed. The existing Vercel keep-alive is independent.
begin;
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
do $$ begin
 if not exists(select from vault.secrets where name='mk_notification_secret') then
   raise exception 'Provision Vault before scheduling';
 end if;
end $$;
select cron.schedule('milekeeper-reminders','*/5 * * * *',$job$
  select net.http_post(
    url:='https://milekeeper.vercel.app/api/notifications/cron',
    headers:=jsonb_build_object('Content-Type','application/json','x-mk-secret',
      (select decrypted_secret from vault.decrypted_secrets where name='mk_notification_secret')),
    body:='{}'::jsonb,timeout_milliseconds:=230000
  );
$job$);
commit;
