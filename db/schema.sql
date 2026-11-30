-- =============================================================================
-- WhatsApp Campaign Manager — database schema
-- =============================================================================
-- Based on the original pg_dump of the `whatsapp_campaign` schema
-- (whatsapp-db-recovery.zip -> 01_whatsapp_campaign_schema.sql, Postgres 15.8),
-- plus what the current app code and the n8n bulk-send workflow need.
--
-- Column names and types follow the original dump. Differences are marked
-- "CHANGED vs dump" / "ADDED vs dump" below, and listed here:
--   1. wa_contacts.custom_fields jsonb           (ADDED: current code needs it; same as recovery 03_patches.sql)
--   2. wa_contacts.lead_id UNIQUE               (ADDED: app updates by lead_id with .single())
--   3. wa_message_history (lead_id, created_date) index  (ADDED: /messages loads by lead)
--   4. public.user_senders                       (ADDED: n8n bulk-send reads it; not in the recovery zip)
--   5. No grants to `anon`; RLS on every table   (CHANGED: the dump gave anon ALL on every table,
--                                                 i.e. anyone with the public anon key could read/write)
--   6. contact_summaries uses security_invoker   (CHANGED: so RLS applies through the view)
--   7. wa_campaigns.id uses identity instead of serial (same integer type and behaviour)
--
-- Layout
--   public.user_schema                 -> login -> client schema mapping (+ UI settings)
--   public.user_senders                -> WhatsApp sender number per login (n8n)
--   <schema>.wa_prompts                -> GPT prompts for auto-reply
--   <schema>.wa_campaigns              -> bulk template campaigns
--   <schema>.wa_contacts               -> leads (one row per phone number)
--   <schema>.wa_message_history        -> every in/out message (mostly written by n8n)
--   <schema>.contact_summaries (VIEW)  -> contact list on /messages
--
-- Restore on a new Supabase project (SQL editor)
--   1. Run this whole file.
--   2. select public.setup_wa_client_schema('whatsapp_campaign');   -- original schema name
--   3. Settings -> API -> Exposed schemas: add whatsapp_campaign.
--   4. Create the login (Authentication -> Users), then insert its rows into
--      public.user_schema and public.user_senders (examples at the bottom).
--   5. Point the app's .env and the n8n "Supabase account" credential at the
--      new project. n8n must use the service_role key (it bypasses RLS).
-- =============================================================================

create extension if not exists pgcrypto;  -- gen_random_uuid()

-- -----------------------------------------------------------------------------
-- public.user_schema
-- Read by middleware.ts, /api/user-schema, /api/user-schema/custom-settings.
-- Not in the dump; same shape as recovery 02_public_user_schema.sql.
-- -----------------------------------------------------------------------------
create table if not exists public.user_schema (
  id              uuid primary key default gen_random_uuid(),
  auth_user_id    uuid not null unique references auth.users (id) on delete cascade,
  username        text,
  schema_name     text not null,
  -- UI shape (src/types/campaign.ts -> CustomSettings):
  -- { "field_configurations": { "lead_status": { "type": "select",
  --     "options": [{"value":"new","label":"New","order":1}, ...],
  --     "default_value": "new", "required": false, "allow_custom": false } } }
  custom_settings jsonb not null default '{}'::jsonb,
  created_date    timestamptz not null default now()
);

alter table public.user_schema enable row level security;

drop policy if exists user_schema_select_own on public.user_schema;
create policy user_schema_select_own on public.user_schema
  for select to authenticated
  using (auth_user_id = auth.uid());

-- CHANGED vs recovery 02: no anon grant (it exposed every login's schema name).
grant select on public.user_schema to authenticated;
grant all    on public.user_schema to service_role;

-- -----------------------------------------------------------------------------
-- public.user_senders   (ADDED: not in the recovery zip)
-- Read by the n8n "Send Bulk Whatsapp Message" workflow (Supabase node,
-- filter auth_user_id = webhook auth_user_id, limit 1):
--   sender_number_id -> POST graph.facebook.com/v23.0/{sender_number_id}/messages
--   sender_number    -> saved as wa_message_history.from_number
-- -----------------------------------------------------------------------------
create table if not exists public.user_senders (
  id               uuid primary key default gen_random_uuid(),
  auth_user_id     uuid not null references auth.users (id) on delete cascade,
  sender_number_id text not null,          -- WhatsApp Cloud API phone_number_id
  sender_number    varchar(20) not null,   -- e.g. 9198xxxxxxxx
  created_date     timestamptz not null default now()
);

create index if not exists user_senders_auth_user_idx on public.user_senders (auth_user_id);

alter table public.user_senders enable row level security;  -- no policies: service_role only
grant all on public.user_senders to service_role;

-- -----------------------------------------------------------------------------
-- public.setup_wa_client_schema(schema_name)
-- Creates one client schema exactly like the original whatsapp_campaign
-- schema (plus the changes listed at the top). Safe to re-run.
-- -----------------------------------------------------------------------------
create or replace function public.setup_wa_client_schema(p_schema text)
returns void
language plpgsql
as $fn$
declare
  -- RLS: a logged-in user may only touch the schema mapped to them.
  v_access text := format(
    'exists (select 1 from public.user_schema us '
    'where us.auth_user_id = auth.uid() and us.schema_name = %L)', p_schema);
  v_table text;
begin
  if p_schema !~ '^[a-z_][a-z0-9_]{0,62}$' then
    raise exception 'Invalid schema name: %', p_schema;
  end if;

  execute format('create schema if not exists %I', p_schema);

  -- Trigger function (same as dump: <schema>.set_updated_timestamp) ----------
  execute format($sql$
    create or replace function %1$I.set_updated_timestamp() returns trigger
    language plpgsql as $t$
    begin
      new.updated_date := now();
      return new;
    end;
    $t$$sql$, p_schema);

  -- wa_prompts (dump) ---------------------------------------------------------
  execute format($sql$
    create table if not exists %1$I.wa_prompts (
      id             bigint generated by default as identity primary key,
      name           text not null,
      gpt_model      text,
      prompt_message text not null,
      created_date   timestamp without time zone not null default now(),
      updated_date   timestamp without time zone not null default now()
    )$sql$, p_schema);

  -- wa_campaigns (dump) -------------------------------------------------------
  -- name is UNIQUE in the original: creating two campaigns with the same
  -- name fails with a 500 from /api/campaigns.
  -- id is integer: n8n casts campaign_id to a number.
  execute format($sql$
    create table if not exists %1$I.wa_campaigns (
      id            integer generated by default as identity primary key,
      name          varchar(120) not null unique,
      description   text,
      template_name varchar(120) not null,
      scheduled_at  timestamp with time zone,
      status        varchar(20) not null default 'draft',
      created_date  timestamp without time zone not null default now(),
      updated_date  timestamp without time zone not null default now(),
      prompt_id     bigint references %1$I.wa_prompts (id) on delete set null,
      auto_reply    boolean default false,
      constraint wa_campaigns_status_check
        check (status in ('draft', 'queued', 'running', 'paused', 'done'))
    )$sql$, p_schema);

  -- wa_contacts (dump + custom_fields + unique lead_id) -----------------------
  execute format($sql$
    create table if not exists %1$I.wa_contacts (
      id            uuid primary key default gen_random_uuid(),
      name          varchar(100),
      phone_number  varchar(20) not null unique,
      created_date  timestamp without time zone default now(),
      lead_id       text unique,                  -- ADDED vs dump: unique
      lead_status   text,
      custom_fields jsonb default '{}'::jsonb     -- ADDED vs dump (03_patches.sql)
    )$sql$, p_schema);

  -- wa_message_history (dump) -------------------------------------------------
  -- n8n bulk-send inserts: from_number, to_number, message_text,
  -- message_type 'Outgoing', lead_id, status 'Draft', is_read true, wa_id,
  -- campaign_id. Incoming replies / status callbacks come from other workflows.
  -- from_number / to_number are NOT NULL as in the dump.
  execute format($sql$
    create table if not exists %1$I.wa_message_history (
      id           uuid primary key default gen_random_uuid(),
      from_number  varchar(20) not null,
      to_number    varchar(20) not null,
      message_text text,
      message_time timestamp without time zone default now(),
      message_type varchar(50),
      wa_id        varchar(150),
      status       varchar(50),
      lead_id      text,
      is_read      boolean,
      updated_date timestamp without time zone not null default now(),
      created_date timestamp without time zone not null default now(),
      campaign_id  integer references %1$I.wa_campaigns (id) on delete set null
    )$sql$, p_schema);

  -- Indexes (dump) + one ADDED for /messages
  execute format('create index if not exists idx_wamh_campaign on %I.wa_message_history (campaign_id)', p_schema);
  execute format('create index if not exists idx_wamh_status on %I.wa_message_history (status)', p_schema);
  execute format('create index if not exists idx_wamh_to_number on %I.wa_message_history (to_number)', p_schema);
  execute format('create index if not exists idx_wamh_wa_id on %I.wa_message_history (wa_id)', p_schema);
  execute format('create index if not exists idx_wamh_lead_created on %I.wa_message_history (lead_id, created_date)', p_schema);

  -- contact_summaries (dump logic; security_invoker ADDED) --------------------
  -- Only contacts that have at least one message appear (inner join).
  -- unread_count counts every unread row; n8n saves outgoing rows with
  -- is_read = true, so in practice it counts unread incoming messages.
  execute format($sql$
    create or replace view %1$I.contact_summaries
    with (security_invoker = on) as
    select mh.lead_id,
           max(mh.created_date)          as recent_timestamp,
           max(initcap(c.name::text))    as owner_name,
           count(*) - sum(case when mh.is_read then 1 else 0 end) as unread_count,
           (select m.message_text
              from %1$I.wa_message_history m
             where m.lead_id = mh.lead_id
             order by m.created_date desc
             limit 1)                    as recent_message_text
      from %1$I.wa_message_history mh
      join %1$I.wa_contacts c on mh.lead_id = c.lead_id
     group by mh.lead_id
    $sql$, p_schema);

  -- Triggers (dump names) -----------------------------------------------------
  foreach v_table in array array['wa_campaigns', 'wa_message_history', 'wa_prompts'] loop
    execute format('drop trigger if exists %I on %I.%I', 'trg_update_' || v_table, p_schema, v_table);
    execute format('create trigger %I before update on %I.%I for each row execute function %I.set_updated_timestamp()',
                   'trg_update_' || v_table, p_schema, v_table, p_schema);
  end loop;

  -- Grants: authenticated + service_role only (CHANGED vs dump: no anon) ------
  execute format('revoke all on all tables in schema %I from anon', p_schema);
  execute format('grant usage on schema %I to authenticated, service_role', p_schema);
  execute format('grant select, insert, update, delete on all tables in schema %I to authenticated', p_schema);
  execute format('grant usage, select on all sequences in schema %I to authenticated', p_schema);
  execute format('grant all on all tables in schema %I to service_role', p_schema);
  execute format('grant all on all sequences in schema %I to service_role', p_schema);

  -- RLS (ADDED vs dump) -------------------------------------------------------
  foreach v_table in array array['wa_prompts', 'wa_campaigns', 'wa_contacts', 'wa_message_history'] loop
    execute format('alter table %I.%I enable row level security', p_schema, v_table);
    execute format('drop policy if exists %I on %I.%I', v_table || '_owner_all', p_schema, v_table);
    execute format('create policy %I on %I.%I for all to authenticated using (%s) with check (%s)',
                   v_table || '_owner_all', p_schema, v_table, v_access, v_access);
  end loop;

  notify pgrst, 'reload schema';
end;
$fn$;

revoke all on function public.setup_wa_client_schema(text) from public, anon, authenticated;

-- =============================================================================
-- Example: restore the original setup
-- =============================================================================
-- select public.setup_wa_client_schema('whatsapp_campaign');
--
-- insert into public.user_schema (auth_user_id, username, schema_name, custom_settings)
-- values ('<auth.users.id>', 'admin', 'whatsapp_campaign',
--   '{"field_configurations":{"lead_status":{"type":"select","options":[
--      {"value":"new","label":"New","order":1},
--      {"value":"contacted","label":"Contacted","order":2},
--      {"value":"interested","label":"Interested","order":3},
--      {"value":"converted","label":"Converted","order":4},
--      {"value":"lost","label":"Lost","order":5}],
--    "default_value":"new","required":false,"allow_custom":false}}}'::jsonb);
--
-- insert into public.user_senders (auth_user_id, sender_number_id, sender_number)
-- values ('<auth.users.id>', '<meta phone_number_id>', '<sender number>');
