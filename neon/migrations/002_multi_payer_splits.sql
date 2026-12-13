-- ============================================================================
-- Migration 002: Support multiple payers per expense_split
-- ============================================================================

alter table public.expense_splits
  add column if not exists payers jsonb not null default '[]'::jsonb;
