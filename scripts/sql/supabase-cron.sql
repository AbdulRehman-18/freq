-- Install ONLY on the existing dedicated FREQ project, after reviewing
-- docs/RENDER.md. This file creates no job, credentials, tables or user rows.
-- Enable pg_net, pg_cron, pgcrypto (extensions schema) and Vault first.
begin;

-- Verify the extension interfaces actually exist, without contacting them.
do $$
begin
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null
     or to_regprocedure('extensions.hmac(text,text,text)') is null
     or to_regclass('vault.decrypted_secrets') is null
  then raise exception 'Enable pg_net, pgcrypto in extensions, and Vault before installing FREQ scheduler'; end if;
end;
$$;

-- Match the Python ZoneInfo fold=0 rule. PostgreSQL normally selects the
-- later instant of an ambiguous wall time. The previous day's offset finds
-- the earlier valid instant; nonexistent spring-forward times use the
-- ordinary standard-offset resolution, the same as Python's fold=0.
create or replace function freq.cron_wall_time(local_wall timestamp, station_zone text)
returns timestamptz
language sql stable strict security invoker
set search_path = pg_catalog
as $$
  with resolved as (
    select local_wall at time zone station_zone as ordinary,
           (local_wall - ((local_wall - interval '1 day') -
             (((local_wall - interval '1 day') at time zone station_zone) at time zone 'UTC')))
             at time zone 'UTC' as prior
  )
  select case when prior at time zone station_zone = local_wall
              then least(ordinary, prior) else ordinary end
  from resolved;
$$;

create or replace function freq.cron_has_due(moment timestamptz)
returns boolean
language sql stable strict security invoker
set search_path = pg_catalog
as $$
  select exists(
    select 1 from freq.episodes e
    where e.lease < extract(epoch from moment)
      and (e.status = 'working' or (e.status = 'queued' and e.attempts < 3))
  ) or exists(
    select 1
    from freq.stations s
    cross join lateral (select (moment at time zone s.zone)::date as today) a
    cross join lateral (
      select freq.cron_wall_time(a.today + s.alarm::time, s.zone) as today_cutoff
    ) b
    cross join lateral (
      select case when moment >= b.today_cutoff then a.today else a.today-1 end as day,
             case when moment >= b.today_cutoff then b.today_cutoff
                  else freq.cron_wall_time((a.today-1) + s.alarm::time, s.zone) end as cutoff
    ) c
    where exists (select 1 from freq.drops d where d.station=s.id
      and d.episode is null and d.created <= extract(epoch from c.cutoff))
      and not exists (select 1 from freq.episodes e where e.station=s.id and e.day=c.day::text)
  );
$$;

-- Only an actual due/recoverable broadcast may wake the service; a recent
-- worker heartbeat indicates it will handle the work itself. Throttle failed
-- cold-start/network signals to one per three minutes using the existing
-- durable operations table (the worker continues to own all episode leases).
create or replace function freq.cron_wake_due()
returns bigint
language plpgsql volatile security invoker
set search_path = pg_catalog
as $$
declare
  moment timestamptz := clock_timestamp();
  epoch bigint := floor(extract(epoch from moment))::bigint;
  stamp text := epoch::text;
  target text;
  signing_key text;
  accepted text;
  request_id bigint;
begin
  if not pg_try_advisory_xact_lock(8142300) then return null; end if;
  if exists (select 1 from freq.service_status
             where name='worker' and status='online' and updated > epoch - 90)
     or not freq.cron_has_due(moment) then return null; end if;

  -- Resolve only admin-managed Vault settings, not any user-supplied URL.
  -- Fail closed on missing, duplicate or malformed settings.
  select case when count(*)=1 then min(decrypted_secret) end into target
    from vault.decrypted_secrets where name='freq_scheduler_url';
  select case when count(*)=1 then min(decrypted_secret) end into signing_key
    from vault.decrypted_secrets where name='freq_scheduler_secret';
  if target is null or target !~ '^https://[a-z0-9]([a-z0-9-]*[a-z0-9])?\.onrender\.com/internal/scheduler/wake$'
     or signing_key is null or signing_key !~ '^[0-9a-f]{64}$'
  then raise exception 'FREQ scheduler Vault configuration missing or invalid'; end if;

  insert into freq.service_status(name,updated,status)
    values ('cron-wake',epoch,'requested')
    on conflict(name) do update set updated=excluded.updated,status=excluded.status
    where service_status.updated <= epoch-180
    returning name into accepted;
  if accepted is null then return null; end if;

  -- Request queue contains only a short-lived operation-specific signature,
  -- never the Vault key, API keys, private recordings or family metadata.
  request_id := net.http_post(
    url := target,
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type','application/json',
      'X-Freq','1',
      'X-Freq-Scheduler-Timestamp',stamp,
      'X-Freq-Scheduler-Signature',encode(extensions.hmac('freq.scheduler.wake.v1.' || stamp || '.{}', signing_key, 'sha256'),'hex')
    ),
    timeout_milliseconds := 120000
  );
  return request_id;
end;
$$;

-- Existing private schema/table grants and RLS are not changed. The job
-- runs as its creating admin; no SECURITY DEFINER or client grants.
revoke all on function freq.cron_wall_time(timestamp,text) from public, anon, authenticated, service_role;
revoke all on function freq.cron_has_due(timestamptz) from public, anon, authenticated, service_role;
revoke all on function freq.cron_wake_due() from public, anon, authenticated, service_role;
commit;
