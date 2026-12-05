import 'server-only';
import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PUBLIC_ENV } from '../env';

export async function supabaseServer(): Promise<SupabaseClient> {
  const cookieStore = await cookies();
  return createServerClient(PUBLIC_ENV.supabaseUrl, PUBLIC_ENV.supabaseAnonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Server Component থেকে কুকি লেখা যায় না — proxy.ts সেশন রিফ্রেশ করে
        }
      },
    },
  });
}

export type AuthResult = { ok: true; supabase: SupabaseClient; userId: string } | { ok: false; response: NextResponse };

/** API রুটের জন্য: লগইন ও মালিক কি না যাচাই */
export async function requireOwner(): Promise<AuthResult> {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.getClaims();
  const userId = data?.claims?.sub;
  if (error || !userId) {
    return { ok: false, response: NextResponse.json({ error: 'লগইন করুন' }, { status: 401 }) };
  }
  const { data: isOwner, error: e2 } = await supabase.rpc('is_owner');
  if (e2 || isOwner !== true) {
    return { ok: false, response: NextResponse.json({ error: 'অনুমতি নেই' }, { status: 403 }) };
  }
  return { ok: true, supabase, userId };
}
