-- ============================================================================
-- LedgerLens: Neon PostgreSQL Schema, Auth Tables, Indexes, Triggers & RLS
-- ============================================================================

create extension if not exists "pgcrypto";

-- ----------------------------------------------------------------------------
-- Shared Trigger Function: updated_at
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- Current User Helper (for Row Level Security when app.current_user_id is set)
-- ----------------------------------------------------------------------------
create or replace function public.current_app_user_id()
returns uuid
language sql
stable
as $$
  select nullif(current_setting('app.current_user_id', true), '')::uuid;
$$;

-- ----------------------------------------------------------------------------
-- 0. Authentication Tables (users & password_reset_tokens)
-- ----------------------------------------------------------------------------
create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  email text unique not null,
  password_hash text not null,
  token_version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_users_email_lower on public.users (lower(email));

drop trigger if exists trg_users_updated_at on public.users;
create trigger trg_users_updated_at
  before update on public.users
  for each row execute function public.set_updated_at();

create table if not exists public.password_reset_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  token_hash text unique not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_password_reset_user on public.password_reset_tokens(user_id);
create index if not exists idx_password_reset_expires on public.password_reset_tokens(expires_at);

-- ----------------------------------------------------------------------------
-- 1. profiles
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references public.users(id) on delete cascade,
  email text,
  full_name text,
  avatar_url text,
  preferred_currency text not null default 'USD' check (char_length(preferred_currency) = 3),
  monthly_budget numeric(14, 2) check (monthly_budget is null or monthly_budget >= 0),
  email_submission_token text unique not null default encode(gen_random_bytes(16), 'hex'),
  email_submission_verified boolean not null default false,
  telegram_chat_id bigint unique,
  telegram_username text,
  telegram_link_code text,
  telegram_link_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

alter table public.profiles enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles for select
  using (public.current_app_user_id() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles for update
  using (public.current_app_user_id() = id)
  with check (public.current_app_user_id() = id);

-- ----------------------------------------------------------------------------
-- 2. receipts
-- ----------------------------------------------------------------------------
create table if not exists public.receipts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,

  -- Original file metadata (stored outside public webroot)
  file_path text not null,
  file_name text not null,
  file_mime_type text not null,
  file_size_bytes bigint not null check (file_size_bytes >= 0),
  file_hash text not null,
  source text not null default 'web' check (source in ('web', 'email', 'telegram')),

  -- Processing lifecycle
  status text not null default 'pending' check (status in ('pending', 'processing', 'processed', 'needs_review', 'failed')),
  needs_review boolean not null default false,
  is_manually_corrected boolean not null default false,

  -- Extracted financial fields (nullable when unreadable; never fabricated)
  merchant_name text,
  transaction_date date,
  total_amount numeric(14, 2),
  original_currency text check (original_currency is null or char_length(original_currency) = 3),
  tax_amount numeric(14, 2),
  category text,
  notes text,

  -- Currency conversion fields (populated strictly via real FX API)
  reporting_currency text check (reporting_currency is null or char_length(reporting_currency) = 3),
  exchange_rate numeric(18, 8),
  converted_amount numeric(14, 2),
  exchange_rate_date date,
  is_fallback_rate boolean not null default false,
  rate_source text,

  -- AI extraction & validation artifacts
  confidence_scores jsonb not null default '{}'::jsonb,
  validation_warnings jsonb not null default '[]'::jsonb,
  is_duplicate_of uuid references public.receipts(id) on delete set null,
  raw_ocr_text text,
  raw_ai_json jsonb,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_receipts_user_id on public.receipts(user_id);
create index if not exists idx_receipts_user_date on public.receipts(user_id, transaction_date desc);
create index if not exists idx_receipts_user_hash on public.receipts(user_id, file_hash);
create index if not exists idx_receipts_user_category on public.receipts(user_id, category);
create index if not exists idx_receipts_status on public.receipts(user_id, status);

drop trigger if exists trg_receipts_updated_at on public.receipts;
create trigger trg_receipts_updated_at
  before update on public.receipts
  for each row execute function public.set_updated_at();

alter table public.receipts enable row level security;

drop policy if exists "receipts_own_all" on public.receipts;
create policy "receipts_own_all"
  on public.receipts for all
  using (public.current_app_user_id() = user_id)
  with check (public.current_app_user_id() = user_id);

-- ----------------------------------------------------------------------------
-- 3. receipt_line_items
-- ----------------------------------------------------------------------------
create table if not exists public.receipt_line_items (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.receipts(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  description text not null,
  quantity numeric(12, 3),
  unit_price numeric(14, 2),
  amount numeric(14, 2),
  line_order integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_line_items_receipt on public.receipt_line_items(receipt_id);
create index if not exists idx_line_items_user on public.receipt_line_items(user_id);

alter table public.receipt_line_items enable row level security;

drop policy if exists "line_items_own_all" on public.receipt_line_items;
create policy "line_items_own_all"
  on public.receipt_line_items for all
  using (public.current_app_user_id() = user_id)
  with check (public.current_app_user_id() = user_id);

-- ----------------------------------------------------------------------------
-- 4. exchange_rates (shared historical FX cache)
-- ----------------------------------------------------------------------------
create table if not exists public.exchange_rates (
  id uuid primary key default gen_random_uuid(),
  base_currency text not null check (char_length(base_currency) = 3),
  target_currency text not null check (char_length(target_currency) = 3),
  requested_date date not null,
  effective_date date not null,
  rate numeric(18, 8) not null check (rate > 0),
  is_fallback boolean not null default false,
  source text not null default 'frankfurter',
  fetched_at timestamptz not null default now(),
  unique (base_currency, target_currency, requested_date, source)
);

create index if not exists idx_exchange_rates_lookup
  on public.exchange_rates(base_currency, target_currency, requested_date);

-- ----------------------------------------------------------------------------
-- 5. spending_policies
-- ----------------------------------------------------------------------------
create table if not exists public.spending_policies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  name text not null,
  rule_type text not null check (
    rule_type in (
      'max_transaction',
      'category_max_transaction',
      'weekly_limit',
      'monthly_limit',
      'category_monthly_limit',
      'prohibited_keyword'
    )
  ),
  category text,
  threshold_amount numeric(14, 2) check (threshold_amount is null or threshold_amount >= 0),
  currency text not null default 'USD' check (char_length(currency) = 3),
  prohibited_keywords text[] not null default '{}',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_spending_policies_user on public.spending_policies(user_id);

drop trigger if exists trg_spending_policies_updated_at on public.spending_policies;
create trigger trg_spending_policies_updated_at
  before update on public.spending_policies
  for each row execute function public.set_updated_at();

alter table public.spending_policies enable row level security;

drop policy if exists "policies_own_all" on public.spending_policies;
create policy "policies_own_all"
  on public.spending_policies for all
  using (public.current_app_user_id() = user_id)
  with check (public.current_app_user_id() = user_id);

-- ----------------------------------------------------------------------------
-- 6. policy_violations
-- ----------------------------------------------------------------------------
create table if not exists public.policy_violations (
  id uuid primary key default gen_random_uuid(),
  policy_id uuid not null references public.spending_policies(id) on delete cascade,
  receipt_id uuid not null references public.receipts(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  policy_name text not null,
  violated_condition text not null,
  actual_amount numeric(14, 2),
  allowed_limit numeric(14, 2),
  exceeded_amount numeric(14, 2),
  currency text check (currency is null or char_length(currency) = 3),
  status text not null default 'open' check (status in ('open', 'acknowledged', 'dismissed')),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (policy_id, receipt_id)
);

create index if not exists idx_policy_violations_user on public.policy_violations(user_id);
create index if not exists idx_policy_violations_receipt on public.policy_violations(receipt_id);

alter table public.policy_violations enable row level security;

drop policy if exists "violations_own_all" on public.policy_violations;
create policy "violations_own_all"
  on public.policy_violations for all
  using (public.current_app_user_id() = user_id)
  with check (public.current_app_user_id() = user_id);

-- ----------------------------------------------------------------------------
-- 7. expense_groups & 8. group_members
-- ----------------------------------------------------------------------------
create table if not exists public.expense_groups (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.users(id) on delete cascade,
  name text not null,
  description text,
  default_currency text not null default 'USD' check (char_length(default_currency) = 3),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_expense_groups_owner on public.expense_groups(owner_id);

drop trigger if exists trg_expense_groups_updated_at on public.expense_groups;
create trigger trg_expense_groups_updated_at
  before update on public.expense_groups
  for each row execute function public.set_updated_at();

create table if not exists public.group_members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.expense_groups(id) on delete cascade,
  user_id uuid references public.users(id) on delete set null,
  display_name text not null,
  email text,
  role text not null default 'member' check (role in ('owner', 'member')),
  created_at timestamptz not null default now()
);

create index if not exists idx_group_members_group on public.group_members(group_id);
create index if not exists idx_group_members_user on public.group_members(user_id);

create or replace function public.is_group_member(p_group_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.expense_groups g
    where g.id = p_group_id and g.owner_id = public.current_app_user_id()
  )
  or exists (
    select 1 from public.group_members m
    where m.group_id = p_group_id and m.user_id = public.current_app_user_id()
  );
$$;

alter table public.expense_groups enable row level security;
alter table public.group_members enable row level security;

drop policy if exists "expense_groups_member" on public.expense_groups;
create policy "expense_groups_member"
  on public.expense_groups for select
  using (public.is_group_member(id));

drop policy if exists "expense_groups_owner_write" on public.expense_groups;
create policy "expense_groups_owner_write"
  on public.expense_groups for all
  using (public.current_app_user_id() = owner_id)
  with check (public.current_app_user_id() = owner_id);

drop policy if exists "group_members_member" on public.group_members;
create policy "group_members_member"
  on public.group_members for select
  using (public.is_group_member(group_id));

drop policy if exists "group_members_owner_write" on public.group_members;
create policy "group_members_owner_write"
  on public.group_members for all
  using (
    exists (
      select 1 from public.expense_groups g
      where g.id = group_id and g.owner_id = public.current_app_user_id()
    )
  )
  with check (
    exists (
      select 1 from public.expense_groups g
      where g.id = group_id and g.owner_id = public.current_app_user_id()
    )
  );

-- ----------------------------------------------------------------------------
-- 9. expense_splits
-- ----------------------------------------------------------------------------
create table if not exists public.expense_splits (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.expense_groups(id) on delete cascade,
  receipt_id uuid references public.receipts(id) on delete set null,
  created_by uuid not null references public.users(id) on delete cascade,
  paid_by_member_id uuid not null references public.group_members(id) on delete restrict,
  description text not null,
  expense_date date not null default current_date,
  total_amount numeric(14, 2) not null check (total_amount > 0),
  currency text not null check (char_length(currency) = 3),
  split_type text not null default 'equal' check (split_type in ('equal', 'custom')),
  shares jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_expense_splits_group on public.expense_splits(group_id);
create index if not exists idx_expense_splits_receipt on public.expense_splits(receipt_id);

alter table public.expense_splits enable row level security;

drop policy if exists "expense_splits_member_select" on public.expense_splits;
create policy "expense_splits_member_select"
  on public.expense_splits for select
  using (public.is_group_member(group_id));

drop policy if exists "expense_splits_member_write" on public.expense_splits;
create policy "expense_splits_member_write"
  on public.expense_splits for all
  using (
    public.current_app_user_id() = created_by
    or exists (
      select 1 from public.expense_groups g
      where g.id = group_id and g.owner_id = public.current_app_user_id()
    )
  )
  with check (
    public.current_app_user_id() = created_by
    and public.is_group_member(group_id)
  );

-- ----------------------------------------------------------------------------
-- 10. settlements
-- ----------------------------------------------------------------------------
create table if not exists public.settlements (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.expense_groups(id) on delete cascade,
  from_member_id uuid not null references public.group_members(id) on delete cascade,
  to_member_id uuid not null references public.group_members(id) on delete cascade,
  amount numeric(14, 2) not null check (amount > 0),
  currency text not null check (char_length(currency) = 3),
  status text not null default 'suggested' check (status in ('suggested', 'recorded')),
  settled_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_settlements_group on public.settlements(group_id);

alter table public.settlements enable row level security;

drop policy if exists "settlements_member_select" on public.settlements;
create policy "settlements_member_select"
  on public.settlements for select
  using (public.is_group_member(group_id));

drop policy if exists "settlements_owner_write" on public.settlements;
create policy "settlements_owner_write"
  on public.settlements for all
  using (
    exists (
      select 1 from public.expense_groups g
      where g.id = group_id and g.owner_id = public.current_app_user_id()
    )
  )
  with check (
    exists (
      select 1 from public.expense_groups g
      where g.id = group_id and g.owner_id = public.current_app_user_id()
    )
  );

-- ----------------------------------------------------------------------------
-- 11. processing_logs
-- ----------------------------------------------------------------------------
create table if not exists public.processing_logs (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid references public.receipts(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  stage text not null,
  status text not null check (status in ('started', 'succeeded', 'warning', 'failed')),
  message text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_processing_logs_receipt on public.processing_logs(receipt_id);
create index if not exists idx_processing_logs_user on public.processing_logs(user_id, created_at desc);

alter table public.processing_logs enable row level security;

drop policy if exists "processing_logs_own_all" on public.processing_logs;
create policy "processing_logs_own_all"
  on public.processing_logs for all
  using (public.current_app_user_id() = user_id)
  with check (public.current_app_user_id() = user_id);
