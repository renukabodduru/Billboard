export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export interface Profile {
  id: string;
  email: string | null;
  full_name: string | null;
  avatar_url: string | null;
  preferred_currency: string;
  monthly_budget: number | null;
  email_submission_token: string;
  email_submission_verified: boolean;
  telegram_chat_id: number | null;
  telegram_username: string | null;
  telegram_link_code: string | null;
  telegram_link_expires_at: string | null;
  created_at: string;
  updated_at: string;
}

export type ReceiptStatus =
  | "pending"
  | "processing"
  | "processed"
  | "needs_review"
  | "failed";

export interface ConfidenceScores {
  merchant?: number | null;
  date?: number | null;
  total?: number | null;
  currency?: number | null;
  tax?: number | null;
  category?: number | null;
}

export interface ValidationWarning {
  id?: string;
  code: string;
  severity: "info" | "warning" | "error";
  message: string;
  field?: string;
  related_receipt_id?: string;
  resolved?: boolean;
  resolved_at?: string;
  resolution_note?: string;
}

export interface Receipt {
  id: string;
  user_id: string;
  file_path: string;
  file_name: string;
  file_mime_type: string;
  file_size_bytes: number;
  file_hash: string;
  source: "web" | "email" | "telegram";
  status: ReceiptStatus;
  needs_review: boolean;
  is_manually_corrected: boolean;
  merchant_name: string | null;
  transaction_date: string | null;
  total_amount: number | null;
  original_currency: string | null;
  tax_amount: number | null;
  category: string | null;
  notes: string | null;
  reporting_currency: string | null;
  exchange_rate: number | null;
  converted_amount: number | null;
  exchange_rate_date: string | null;
  is_fallback_rate: boolean;
  rate_source: string | null;
  confidence_scores: ConfidenceScores;
  validation_warnings: ValidationWarning[];
  is_duplicate_of: string | null;
  raw_ocr_text: string | null;
  raw_ai_json: Json | null;
  created_at: string;
  updated_at: string;
}

export interface ReceiptLineItem {
  id: string;
  receipt_id: string;
  user_id: string;
  description: string;
  quantity: number | null;
  unit_price: number | null;
  amount: number | null;
  line_order: number;
  created_at: string;
}

export interface ExchangeRateRecord {
  id: string;
  base_currency: string;
  target_currency: string;
  requested_date: string;
  effective_date: string;
  rate: number;
  is_fallback: boolean;
  source: string;
  fetched_at: string;
}

export type PolicyRuleType =
  | "max_transaction"
  | "category_max_transaction"
  | "weekly_limit"
  | "monthly_limit"
  | "category_monthly_limit"
  | "prohibited_keyword";

export interface SpendingPolicy {
  id: string;
  user_id: string;
  name: string;
  rule_type: PolicyRuleType;
  category: string | null;
  threshold_amount: number | null;
  currency: string;
  prohibited_keywords: string[];
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface PolicyViolation {
  id: string;
  policy_id: string;
  receipt_id: string;
  user_id: string;
  policy_name: string;
  violated_condition: string;
  actual_amount: number | null;
  allowed_limit: number | null;
  exceeded_amount: number | null;
  currency: string | null;
  status: "open" | "acknowledged" | "dismissed";
  resolved_at: string | null;
  created_at: string;
}

export interface ExpenseGroup {
  id: string;
  owner_id: string;
  name: string;
  description: string | null;
  default_currency: string;
  created_at: string;
  updated_at: string;
}

export interface GroupMember {
  id: string;
  group_id: string;
  user_id: string | null;
  display_name: string;
  email: string | null;
  role: "owner" | "member";
  created_at: string;
}

export interface SplitShare {
  member_id: string;
  amount: number;
}

export interface ExpenseSplit {
  id: string;
  group_id: string;
  receipt_id: string | null;
  created_by: string;
  paid_by_member_id: string;
  payers?: SplitShare[];
  description: string;
  expense_date: string;
  total_amount: number;
  currency: string;
  split_type: "equal" | "custom";
  shares: SplitShare[];
  created_at: string;
}

export interface Settlement {
  id: string;
  group_id: string;
  from_member_id: string;
  to_member_id: string;
  amount: number;
  currency: string;
  status: "suggested" | "recorded";
  settled_at: string | null;
  created_at: string;
}

export interface ProcessingLog {
  id: string;
  receipt_id: string | null;
  user_id: string;
  stage: string;
  status: "started" | "succeeded" | "warning" | "failed";
  message: string;
  metadata: Json;
  created_at: string;
}
