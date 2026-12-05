// লিড পাতার জন্য Google থেকে তাজা তথ্য (নাম, ফোন, রেটিং) — জমা হয় না, শুধু দেখানো হয়।
// শুধু আপনার লিডের place_id-র জন্য চলে, যাতে কেউ সার্ভার কী দিয়ে অন্য খোঁজ চালাতে না পারে।

import { NextResponse } from 'next/server';
import { requireOwner } from '@/lib/supabase/server';
import { freshPlace, GoogleError, PLACE_ID_RE } from '@/lib/google';

export const dynamic = 'force-dynamic';

export async function GET(_req: Request, ctx: { params: Promise<{ placeId: string }> }) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;
  const { placeId } = await ctx.params;
  if (!PLACE_ID_RE.test(placeId)) return NextResponse.json({ error: 'ভুল place_id' }, { status: 400 });

  const { data: lead, error } = await auth.supabase.from('leads').select('id').eq('place_id', placeId).maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!lead) return NextResponse.json({ error: 'লিড পাওয়া যায়নি' }, { status: 404 });

  await auth.supabase.rpc('increment_usage', { p_kind: 'places_details_enterprise', p_n: 1 });
  try {
    const place = await freshPlace(placeId);
    if (!place) return NextResponse.json({ gone: true }, { status: 404 });
    // অক্ষাংশ-দ্রাঘিমাংশ ৩০ দিন পর্যন্ত রাখা যায় (ম্যাপের পিনের জন্য)
    if (place.location) {
      await auth.supabase
        .from('leads')
        .update({ lat: place.location.lat, lng: place.location.lng, latlng_fetched_at: new Date().toISOString() })
        .eq('id', lead.id);
    }
    return NextResponse.json(place);
  } catch (e) {
    const status = e instanceof GoogleError ? (e.status === 429 ? 429 : 502) : 502;
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Google থেকে তথ্য আনা যায়নি' }, { status });
  }
}
