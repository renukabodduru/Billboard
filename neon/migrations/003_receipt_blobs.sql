-- ============================================================================
-- Migration 003: Durable PostgreSQL receipt blob storage for serverless hosts
-- ============================================================================

create table if not exists public.receipt_blobs (
  receipt_id uuid primary key references public.receipts(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  content bytea not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_receipt_blobs_user on public.receipt_blobs(user_id);

alter table public.receipt_blobs enable row level security;

drop policy if exists "receipt_blobs_own_all" on public.receipt_blobs;
create policy "receipt_blobs_own_all"
  on public.receipt_blobs for all
  using (public.current_app_user_id() = user_id)
  with check (public.current_app_user_id() = user_id);
