// UI-র বাংলা লেবেল

import type { ScoreKey } from './score';
import type { ActivityKind, LeadStatus, Outcome, SiteStatus, WorkStatus } from './types';

export const STATUS_LABELS: Record<LeadStatus, string> = {
  new: 'নতুন',
  contacted: 'যোগাযোগ',
  replied: 'উত্তর',
  meeting: 'মিটিং',
  won: 'ডিল',
  lost: 'বাতিল',
  skip: 'বাদ',
};

/** কানবানের কলামের ক্রম */
export const PIPELINE_COLUMNS: LeadStatus[] = ['new', 'contacted', 'replied', 'meeting', 'won', 'lost'];

export const SITE_LABELS: Record<SiteStatus, string> = {
  none: 'ওয়েবসাইট নেই',
  social_only: 'শুধু Facebook/সোশ্যাল পেজ',
  ok: 'ওয়েবসাইট আছে',
  broken: 'সাইট ভাঙা / খোলে না',
  unknown: 'যাচাই করা যায়নি',
};

export const REASON_LABELS: Record<ScoreKey, string> = {
  no_website: 'ওয়েবসাইট নেই',
  social_only: 'ওয়েবসাইটের জায়গায় শুধু সোশ্যাল পেজ',
  broken_site: 'সাইট ভাঙা বা খোলে না',
  slow_mobile: 'মোবাইলে সাইট ধীর (PageSpeed ৫০-এর কম)',
  no_ssl: 'SSL নেই (https নয়)',
  outdated: 'কপিরাইট সাল ৩ বছরের বেশি পুরনো',
  strong_reputation: 'রেটিং ৪.০+ ও রিভিউ ৫০+',
  new_business: 'সাপ্তাহিক স্ক্যানে নতুন ব্যবসা',
  competitor_has_site: 'পাশের প্রতিযোগীর সাইট আছে',
  review_complaints: 'রিভিউতে যোগাযোগ/অর্ডারের অভিযোগ',
  no_phone: 'ফোন নম্বর নেই',
};

export const SKIP_LABELS: Record<string, string> = {
  closed_permanently: 'স্থায়ীভাবে বন্ধ',
  chain: 'চেইন ব্র্যান্ড',
  not_found: 'Google-এ আর পাওয়া যায় না',
  do_not_contact: 'আর যোগাযোগ নয় তালিকায়',
};

export const OUTCOME_LABELS: Record<Outcome, string> = {
  interested: 'আগ্রহী',
  meeting_set: 'মিটিং ঠিক',
  won: 'ডিল হয়েছে',
  not_now: 'পরে বলেছে',
  no_answer: 'ফোন ধরেনি',
  no: 'না / আর ফোন নয়',
  wrong_number: 'ভুল নম্বর',
  sent: 'বার্তা পাঠানো হয়েছে',
  note: 'নোট',
};

export const ACTIVITY_LABELS: Record<ActivityKind, string> = {
  call: 'কল',
  whatsapp: 'WhatsApp',
  email: 'ইমেইল',
  meeting: 'মিটিং',
  note: 'নোট',
};

export const WORK_STATUS_LABELS: Record<WorkStatus, string> = {
  pending: 'অপেক্ষায়',
  queued: 'সারিতে',
  running: 'চলছে',
  done: 'শেষ',
  error: 'সমস্যা',
};
