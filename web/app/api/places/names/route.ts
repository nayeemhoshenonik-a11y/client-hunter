// তালিকায় নাম দেখানো (আপনি "নাম দেখান" চাপলে) — Place Details Pro, মাসে ৫,০০০ ফ্রি। জমা হয় না।

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { requireOwner } from '@/lib/supabase/server';
import { PLACE_ID_RE, placeNameOnly } from '@/lib/google';

export const dynamic = 'force-dynamic';

const body = z.object({ placeIds: z.array(z.string().regex(PLACE_ID_RE)).min(1).max(30) });

export async function POST(req: Request) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'ভুল অনুরোধ' }, { status: 400 });

  const ids = [...new Set(parsed.data.placeIds)];
  const { data: rows, error } = await auth.supabase.from('leads').select('place_id').in('place_id', ids);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const allowed = (rows ?? []).map((r) => r.place_id as string);
  if (!allowed.length) return NextResponse.json({ names: {} });

  await auth.supabase.rpc('increment_usage', { p_kind: 'places_details_pro', p_n: allowed.length });
  const names: Record<string, string | null> = {};
  // একসঙ্গে ৫টা করে
  for (let i = 0; i < allowed.length; i += 5) {
    const part = allowed.slice(i, i + 5);
    const res = await Promise.all(part.map((id) => placeNameOnly(id).catch(() => null)));
    part.forEach((id, j) => (names[id] = res[j] ?? null));
  }
  return NextResponse.json({ names });
}
