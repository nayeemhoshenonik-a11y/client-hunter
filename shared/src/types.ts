// ডেটাবেসের টেবিল ও মানগুলোর টাইপ — supabase/migrations/001_init.sql-এর সঙ্গে মিলিয়ে রাখা

export const LEAD_STATUSES = ['new', 'contacted', 'replied', 'meeting', 'won', 'lost', 'skip'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const SITE_STATUSES = ['none', 'social_only', 'ok', 'broken', 'unknown'] as const;
export type SiteStatus = (typeof SITE_STATUSES)[number];

export const CONTACT_KINDS = ['phone', 'whatsapp', 'email', 'facebook', 'instagram', 'other'] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

export const CONTACT_SOURCES = ['website', 'user', 'hunter'] as const;
export type ContactSource = (typeof CONTACT_SOURCES)[number];

export const ACTIVITY_KINDS = ['call', 'whatsapp', 'email', 'meeting', 'note'] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export const OUTCOMES = [
  'interested',
  'meeting_set',
  'won',
  'not_now',
  'no_answer',
  'no',
  'wrong_number',
  'sent',
  'note',
] as const;
export type Outcome = (typeof OUTCOMES)[number];

export const WORK_KINDS = ['search', 'scan_area', 'process_lead', 'brief', 'rewrite_message'] as const;
export type WorkKind = (typeof WORK_KINDS)[number];

export const WORK_STATUSES = ['pending', 'queued', 'running', 'done', 'error'] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];

export type LeadRow = {
  id: string;
  place_id: string;
  status: LeadStatus;
  score: number | null;
  score_reasons: Record<string, number> | null;
  skip_reason: string | null;
  is_new_business: boolean;
  category: string | null;
  area_id: string | null;
  area_label: string | null;
  label: string | null;
  lat: number | null;
  lng: number | null;
  latlng_fetched_at: string | null;
  next_followup_at: string | null;
  notes: string | null;
  processed_at: string | null;
  process_error: string | null;
  created_at: string;
  updated_at: string;
};

export type AuditRow = {
  id: string;
  lead_id: string;
  site_status: SiteStatus;
  final_url: string | null;
  site_host: string | null;
  has_ssl: boolean | null;
  mobile_score: number | null;
  copyright_year: number | null;
  has_online_order: boolean | null;
  has_booking: boolean | null;
  social_links: string[] | null;
  checked_at: string;
};

export type ContactRow = {
  id: string;
  lead_id: string;
  kind: ContactKind;
  value: string;
  source: ContactSource;
  verified: boolean;
  is_invalid: boolean;
  created_at: string;
};

export type ActivityRow = {
  id: string;
  lead_id: string;
  kind: ActivityKind;
  outcome: Outcome | null;
  body: string | null;
  created_at: string;
};

export type SavedAreaRow = {
  id: string;
  name: string;
  query: string;
  included_type: string | null;
  low_lat: number;
  low_lng: number;
  high_lat: number;
  high_lng: number;
  scan_weekly: boolean;
  last_scanned_at: string | null;
  created_at: string;
};

export type WorkRequestRow = {
  id: string;
  kind: WorkKind;
  lead_id: string | null;
  area_id: string | null;
  payload: Record<string, unknown> | null;
  status: WorkStatus;
  result: Record<string, unknown> | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};
