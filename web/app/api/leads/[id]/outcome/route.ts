// কলের পর ফলাফল → স্ট্যাটাস, পরের ফলো-আপ, কাজের লগ (গাইডের অংশ ১১)

import { NextResponse } from 'next/server';
import { z } from 'zod';
import { ACTIVITY_KINDS, applyOutcome, OUTCOMES, toE164BD, type LeadStatus } from '@ch/shared';
import { requireOwner } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const body = z.object({
  outcome: z.enum(OUTCOMES),
  channel: z.enum(ACTIVITY_KINDS),
  note: z.string().max(5000).optional().nullable(),
  meetingAt: z.iso.datetime({ offset: true }).optional().nullable(),
  addDoNotContact: z.boolean().optional(),
  phone: z.string().max(40).optional().nullable(),
});

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireOwner();
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: 'ভুল লিড' }, { status: 400 });
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'ভুল অনুরোধ', details: parsed.error.issues }, { status: 400 });
  const b = parsed.data;
  const sb = auth.supabase;

  const { data: lead, error } = await sb.from('leads').select('id, status, place_id').eq('id', id).maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!lead) return NextResponse.json({ error: 'লিড পাওয়া যায়নি' }, { status: 404 });

  let noAnswerCountBefore = 0;
  if (b.outcome === 'no_answer') {
    const { count } = await sb.from('activities').select('id', { count: 'exact', head: true }).eq('lead_id', id).eq('outcome', 'no_answer');
    noAnswerCountBefore = count ?? 0;
  }

  const r = applyOutcome({
    current: lead.status as LeadStatus,
    outcome: b.outcome,
    noAnswerCountBefore,
    meetingAt: b.meetingAt ? new Date(b.meetingAt) : null,
  });

  const { error: e1 } = await sb.from('activities').insert({
    lead_id: id,
    kind: b.channel,
    outcome: b.outcome,
    body: b.note?.trim() || null,
  });
  if (e1) return NextResponse.json({ error: e1.message }, { status: 500 });

  const update: Record<string, unknown> = { status: r.status };
  if (r.nextFollowupAt !== undefined) update.next_followup_at = r.nextFollowupAt ? r.nextFollowupAt.toISOString() : null;
  const { data: updated, error: e2 } = await sb.from('leads').update(update).eq('id', id).select('*').single();
  if (e2) return NextResponse.json({ error: e2.message }, { status: 500 });

  // ভুল নম্বর: নম্বরটা অকার্যকর চিহ্ন
  if (b.outcome === 'wrong_number' && b.phone) {
    const value = toE164BD(b.phone);
    const { data: upd } = await sb
      .from('contacts')
      .update({ is_invalid: true })
      .eq('lead_id', id)
      .eq('kind', 'phone')
      .eq('value', value)
      .select('id');
    if (!upd?.length) {
      await sb.from('contacts').insert({ lead_id: id, kind: 'phone', value, source: 'user', is_invalid: true });
    }
  }

  // "আর ফোন করবেন না" — সব চ্যানেলে বন্ধ
  if (b.outcome === 'no' && b.addDoNotContact) {
    await sb.from('do_not_contact').upsert({ place_id: lead.place_id, reason: 'asked_no_contact' }, { onConflict: 'place_id', ignoreDuplicates: true });
  }

  return NextResponse.json({ lead: updated, noAnswerExhausted: r.noAnswerExhausted });
}
