-- =====================================================================
-- ক্লায়েন্ট হান্টার — ডেটাবেস (গাইডের অংশ ৬)
-- Supabase SQL Editor-এ পুরো ফাইলটা একবারে চালান। আবার চালালেও ক্ষতি নেই।
--
-- নীতি: Google-এর নাম, ঠিকানা, ফোন বা রিভিউ এখানে জমা হয় না।
-- শুধু place_id (চিরকাল) আর অক্ষাংশ-দ্রাঘিমাংশ (সর্বোচ্চ ৩০ দিন) রাখা হয়।
-- =====================================================================

-- ---------- মালিক (শুধু আপনি) ----------
create table if not exists public.allowed_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.allowed_users where user_id = (select auth.uid()));
$$;

-- প্রথম যে ব্যবহারকারী তৈরি হবে, সে-ই মালিক। পরে কেউ সাইন-আপ করতে পারলেও কিছু দেখবে না।
create or replace function public.claim_first_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.allowed_users) then
    insert into public.allowed_users (user_id) values (new.id) on conflict do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_claim_owner on auth.users;
create trigger on_auth_user_created_claim_owner
  after insert on auth.users
  for each row execute function public.claim_first_owner();

-- ব্যবহারকারী আগে বানানো থাকলে সবচেয়ে পুরনোজন মালিক
insert into public.allowed_users (user_id)
select id from auth.users
where not exists (select 1 from public.allowed_users)
order by created_at
limit 1
on conflict do nothing;

-- ---------- সাপ্তাহিক স্ক্যানের এলাকা ----------
create table if not exists public.saved_areas (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),   -- যেমন "মিরপুর ১০ – রেস্টুরেন্ট"
  query text not null check (char_length(query) between 1 and 200), -- textQuery, যেমন "restaurant"
  included_type text,                                                -- যেমন "restaurant"
  low_lat double precision not null,
  low_lng double precision not null,
  high_lat double precision not null,
  high_lng double precision not null,
  scan_weekly boolean not null default true,
  last_scanned_at timestamptz,
  created_at timestamptz not null default now(),
  check (low_lat < high_lat and low_lng < high_lng),
  check (low_lat >= -90 and high_lat <= 90 and low_lng >= -180 and high_lng <= 180)
);

-- ---------- আগে দেখা place_id ----------
create table if not exists public.seen_places (
  place_id text primary key,                                         -- চিরকাল রাখা যায়
  area_id uuid references public.saved_areas(id) on delete set null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

-- ---------- লিড ----------
create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  place_id text unique not null,
  status text not null default 'new'
    check (status in ('new','contacted','replied','meeting','won','lost','skip')),
  score int check (score between 0 and 100),
  score_reasons jsonb,                     -- কোন সংকেতে কত পয়েন্ট
  skip_reason text,                        -- closed_permanently | chain | not_found | do_not_contact
  is_new_business boolean not null default false,
  source text not null default 'map' check (source in ('map','scan','csv')),
  category text,                           -- আপনার খোঁজার ক্যাটাগরি (আপনার নিজের ইনপুট)
  area_id uuid references public.saved_areas(id) on delete set null,
  area_label text,                         -- আপনার দেওয়া এলাকার নাম
  label text,                              -- কলের পর আপনি নিজে যে নাম নিশ্চিত করেছেন
  lat double precision,
  lng double precision,
  latlng_fetched_at timestamptz,           -- ৩০ দিন পর মুছতে হবে
  next_followup_at timestamptz,
  notes text,
  processed_at timestamptz,
  process_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists leads_status_idx on public.leads (status);
create index if not exists leads_score_idx on public.leads (score desc nulls last);
create index if not exists leads_followup_idx on public.leads (next_followup_at) where next_followup_at is not null;
create index if not exists leads_latlng_idx on public.leads (lat, lng) where lat is not null;
create index if not exists leads_created_idx on public.leads (created_at desc);
create index if not exists leads_area_idx on public.leads (area_id);

-- ---------- ওয়েবসাইট অডিট (লিড প্রতি সর্বশেষটা) ----------
create table if not exists public.audits (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null unique references public.leads(id) on delete cascade,
  site_status text not null check (site_status in ('none','social_only','ok','broken','unknown')),
  final_url text,
  site_host text,
  has_ssl boolean,
  mobile_score int check (mobile_score between 0 and 100),   -- PageSpeed ০–১০০
  copyright_year int,
  has_online_order boolean,
  has_booking boolean,
  social_links jsonb,
  checked_at timestamptz not null default now()
);
create index if not exists audits_host_idx on public.audits (site_host) where site_host is not null;

-- ---------- যোগাযোগ (ব্যবসার নিজের সাইট থেকে, বা আপনি নিজে) ----------
create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  kind text not null check (kind in ('phone','whatsapp','email','facebook','instagram','other')),
  value text not null check (char_length(value) between 1 and 500),
  source text not null default 'website' check (source in ('website','user','hunter')),
  verified boolean not null default false,
  is_invalid boolean not null default false,  -- "ভুল নম্বর"
  created_at timestamptz not null default now(),
  unique (lead_id, kind, value)
);

-- ---------- AI ব্রিফ ----------
create table if not exists public.briefs (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  model text,
  content jsonb not null,                  -- অংশ ১০-এর কাঠামো
  cost_usd numeric(10,6) not null default 0,
  input_tokens int,
  output_tokens int,
  web_searches int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists briefs_lead_idx on public.briefs (lead_id, created_at desc);
create index if not exists briefs_created_idx on public.briefs (created_at);

-- ---------- কল, বার্তা, মিটিং ----------
create table if not exists public.activities (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  kind text not null check (kind in ('call','whatsapp','email','meeting','note')),
  outcome text check (outcome in ('interested','meeting_set','won','not_now','no_answer','no','wrong_number','sent','note')),
  body text check (char_length(body) <= 5000),
  created_at timestamptz not null default now()
);
create index if not exists activities_lead_idx on public.activities (lead_id, created_at desc);
create index if not exists activities_created_idx on public.activities (created_at);

-- ---------- আর যোগাযোগ নয় ----------
create table if not exists public.do_not_contact (
  place_id text primary key,
  reason text,
  created_at timestamptz not null default now()
);

-- ---------- সেটিংস (একটাই সারি) ----------
create table if not exists public.app_settings (
  id int primary key default 1 check (id = 1),
  owner_name text not null default '',
  portfolio_url text not null default '',
  score_weights jsonb not null default '{}'::jsonb,   -- খালি = ডিফল্ট পয়েন্ট
  hot_score int not null default 50 check (hot_score between 1 and 100),   -- গরম লিড (লাল পিন)
  warm_score int not null default 30 check (warm_score between 0 and 99),  -- মাঝারি (হলুদ)
  auto_brief boolean not null default true,
  auto_brief_min_score int not null default 50 check (auto_brief_min_score between 0 and 100),
  brief_on_open boolean not null default true,                         -- লিড খুললে নিজে থেকে ব্রিফ
  brief_use_web_search boolean not null default false,
  brief_system_prompt text,                           -- null = ডিফল্ট প্রম্পট
  whatsapp_daily_limit int not null default 25 check (whatsapp_daily_limit between 1 and 200),
  chain_brands text[],                                -- null = ডিফল্ট তালিকা
  monthly_ai_budget_usd numeric(8,2) not null default 10 check (monthly_ai_budget_usd >= 0),
  daily_details_limit int not null default 300 check (daily_details_limit between 10 and 5000),
  updated_at timestamptz not null default now()
);
insert into public.app_settings (id) values (1) on conflict do nothing;

-- ---------- অ্যাপ → ওয়ার্কার কাজের অনুরোধ ----------
create table if not exists public.work_requests (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('search','scan_area','process_lead','brief','rewrite_message')),
  lead_id uuid references public.leads(id) on delete cascade,
  area_id uuid references public.saved_areas(id) on delete cascade,
  payload jsonb,
  status text not null default 'pending' check (status in ('pending','queued','running','done','error')),
  result jsonb,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists work_requests_pending_idx on public.work_requests (created_at) where status = 'pending';
create index if not exists work_requests_lead_idx on public.work_requests (lead_id, created_at desc);

-- ---------- ব্যবহার গণনা (খরচ নিয়ন্ত্রণ) ----------
create table if not exists public.usage_counters (
  day date not null,
  kind text not null,
  count int not null default 0,
  primary key (day, kind)
);

-- ---------- আগে চালানো ডেটাবেসের হালনাগাদ (এই ফাইল আবার চালালে নতুন অংশগুলো যোগ হয়) ----------
alter table public.app_settings add column if not exists brief_on_open boolean not null default true;
alter table public.briefs alter column cost_usd type numeric(10,6);
alter table public.work_requests drop constraint if exists work_requests_kind_check;
alter table public.work_requests add constraint work_requests_kind_check
  check (kind in ('search','scan_area','process_lead','brief','rewrite_message'));

-- ---------- updated_at নিজে থেকে ----------
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists leads_touch on public.leads;
create trigger leads_touch before update on public.leads
  for each row execute function public.touch_updated_at();
drop trigger if exists work_requests_touch on public.work_requests;
create trigger work_requests_touch before update on public.work_requests
  for each row execute function public.touch_updated_at();
drop trigger if exists app_settings_touch on public.app_settings;
create trigger app_settings_touch before update on public.app_settings
  for each row execute function public.touch_updated_at();

-- ---------- "আর যোগাযোগ নয়" যোগ হলে লিড বাদ ----------
create or replace function public.apply_do_not_contact()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.leads
     set status = 'skip', skip_reason = 'do_not_contact', next_followup_at = null
   where place_id = new.place_id and status not in ('won');
  return new;
end;
$$;

drop trigger if exists do_not_contact_apply on public.do_not_contact;
create trigger do_not_contact_apply after insert on public.do_not_contact
  for each row execute function public.apply_do_not_contact();

-- ---------- ব্যবহার গণনা বাড়ানো (অ্যাপ থেকে) ----------
create or replace function public.increment_usage(p_kind text, p_n int default 1)
returns int
language plpgsql
set search_path = ''
as $$
declare
  v int;
begin
  if p_kind not in ('places_details_pro','places_details_enterprise','places_search_ids','pagespeed','claude_briefs') then
    raise exception 'unknown usage kind %', p_kind;
  end if;
  if p_n < 1 or p_n > 1000 then
    raise exception 'bad count %', p_n;
  end if;
  insert into public.usage_counters as u (day, kind, count)
  values ((now() at time zone 'Asia/Dhaka')::date, p_kind, p_n)
  on conflict (day, kind) do update set count = u.count + excluded.count
  returning count into v;
  return v;
end;
$$;

-- ---------- লিডের সব তথ্য মুছে ফেলা (অনুরোধ এলে) ----------
-- place_id "আর যোগাযোগ নয়" তালিকায় থাকে, যাতে সাপ্তাহিক স্ক্যানে আবার না আসে।
create or replace function public.erase_lead(p_lead_id uuid, p_reason text default 'erase_request')
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_place text;
begin
  select place_id into v_place from public.leads where id = p_lead_id;
  if v_place is null then
    return false;
  end if;
  insert into public.do_not_contact (place_id, reason) values (v_place, left(coalesce(p_reason, 'erase_request'), 200))
  on conflict (place_id) do nothing;
  delete from public.leads where id = p_lead_id;          -- audits, contacts, briefs, activities cascade
  delete from public.seen_places where place_id = v_place;
  return true;
end;
$$;

-- ---------- প্রতিদিনের ক্লিনআপ (ওয়ার্কার চালায়) ----------
create or replace function public.run_daily_cleanup()
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_latlng int;
  v_payload int;
  v_requests int;
  v_usage int;
begin
  -- Google-এর নীতি: অক্ষাংশ-দ্রাঘিমাংশ সর্বোচ্চ ৩০ দিন
  update public.leads set lat = null, lng = null, latlng_fetched_at = null
   where latlng_fetched_at < now() - interval '30 days';
  get diagnostics v_latlng = row_count;

  -- কাজের অনুরোধের অস্থায়ী তথ্য (CSV-র ঘর ইত্যাদি) ১ দিন পর মোছা
  update public.work_requests set payload = null
   where payload is not null and status in ('done','error') and updated_at < now() - interval '1 day';
  get diagnostics v_payload = row_count;

  -- পুরনো কাজের অনুরোধ ৩০ দিন পর মোছা
  delete from public.work_requests where status in ('done','error') and updated_at < now() - interval '30 days';
  get diagnostics v_requests = row_count;

  -- আটকে থাকা অনুরোধ (৬ ঘণ্টার বেশি) ত্রুটি হিসেবে চিহ্ন
  update public.work_requests set status = 'error', error = 'timeout'
   where status in ('queued','running') and updated_at < now() - interval '6 hours';

  delete from public.usage_counters where day < (now() at time zone 'Asia/Dhaka')::date - 400;
  get diagnostics v_usage = row_count;

  return jsonb_build_object('latlng_cleared', v_latlng, 'payloads_cleared', v_payload,
                            'requests_deleted', v_requests, 'usage_rows_deleted', v_usage);
end;
$$;

-- =====================================================================
-- নিরাপত্তা: প্রতিটি টেবিলে RLS; শুধু মালিক (allowed_users) সব দেখতে ও বদলাতে পারে।
-- anon (লগইন ছাড়া) কিছুই পায় না।
-- =====================================================================
do $$
declare
  t text;
begin
  foreach t in array array[
    'allowed_users','saved_areas','seen_places','leads','audits','contacts','briefs',
    'activities','do_not_contact','app_settings','work_requests','usage_counters'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon', t);
    execute format('drop policy if exists owner_all on public.%I', t);
    if t = 'allowed_users' then
      -- মালিক শুধু দেখতে পারে; নতুন মালিক যোগ শুধু SQL Editor থেকে
      execute format('grant select on table public.%I to authenticated', t);
      execute format('revoke insert, update, delete on table public.%I from authenticated', t);
      execute format('create policy owner_all on public.%I for select to authenticated using (public.is_owner())', t);
    elsif t = 'app_settings' then
      execute format('grant select, update on table public.%I to authenticated', t);
      execute format('revoke insert, delete on table public.%I from authenticated', t);
      execute format('create policy owner_all on public.%I for all to authenticated using (public.is_owner()) with check (public.is_owner())', t);
    else
      execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
      execute format('create policy owner_all on public.%I for all to authenticated using (public.is_owner()) with check (public.is_owner())', t);
    end if;
  end loop;
end;
$$;

-- ফাংশনের অনুমতি
revoke all on function public.is_owner() from public, anon;
grant execute on function public.is_owner() to authenticated;
revoke all on function public.claim_first_owner() from public, anon, authenticated;
revoke all on function public.increment_usage(text, int) from public, anon;
grant execute on function public.increment_usage(text, int) to authenticated;
revoke all on function public.erase_lead(uuid, text) from public, anon;
grant execute on function public.erase_lead(uuid, text) to authenticated;
revoke all on function public.run_daily_cleanup() from public, anon, authenticated;
revoke all on function public.apply_do_not_contact() from public, anon, authenticated;
revoke all on function public.touch_updated_at() from public, anon, authenticated;
