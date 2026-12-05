'use client';

import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PUBLIC_ENV } from '../env';

let client: SupabaseClient | null = null;

/** ব্রাউজারের Supabase ক্লায়েন্ট — লগইন সেশন কুকিতে; RLS-এর কারণে শুধু মালিক ডেটা দেখে */
export function supabaseBrowser(): SupabaseClient {
  if (!client) client = createBrowserClient(PUBLIC_ENV.supabaseUrl, PUBLIC_ENV.supabaseAnonKey);
  return client;
}
