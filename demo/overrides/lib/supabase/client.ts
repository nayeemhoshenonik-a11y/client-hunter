'use client';

// ডেমো: Supabase-এর বদলে ব্রাউজারের ভেতরের নকল ডেটাবেস (demo/backend)

import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DEMO_SUPABASE_URL, demoFetch, installDemoBackend } from '@/demo/backend';

let client: SupabaseClient | null = null;

export function supabaseBrowser(): SupabaseClient {
  if (!client) {
    installDemoBackend();
    client = createBrowserClient(DEMO_SUPABASE_URL, 'demo-anon-key', { global: { fetch: demoFetch } });
  }
  return client;
}
