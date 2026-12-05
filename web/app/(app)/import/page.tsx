'use client';

// CSV ইমপোর্ট (গাইডের ফিচার ১১) — Outscraper/Apify থেকে বড় এলাকার তালিকা।
// শুধু নিজের ব্যবহারের জন্য (ম্যাপ স্ক্র্যাপিং Google-এর শর্তের সঙ্গে সাংঘর্ষিক; SaaS-এ নয়)।
// CSV-র নাম/ফোন শুধু যাচাইয়ের সময় ব্যবহার হয়, তারপর মুছে যায়।

import { useState } from 'react';
import Papa from 'papaparse';
import { CATEGORIES, mapCsvRow, type CsvLead } from '@ch/shared';
import { supabaseBrowser } from '@/lib/supabase/client';
import { useToast } from '@/components/Toast';
import { bn, Button, Card, ErrorBox, PageHeader } from '@/components/ui';

const MAX_ROWS = 2000;

type Preview = { valid: CsvLead[]; invalid: number; dupes: number };

export default function ImportPage() {
  const toast = useToast();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [fileName, setFileName] = useState('');
  const [label, setLabel] = useState('');
  const [category, setCategory] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function onFile(f: File | undefined) {
    setPreview(null);
    setError(null);
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) return setError('ফাইল অনেক বড় (সর্বোচ্চ ২০ MB)');
    setFileName(f.name);
    Papa.parse<Record<string, unknown>>(f, {
      header: true,
      skipEmptyLines: true,
      complete: (res) => {
        const seen = new Set<string>();
        const valid: CsvLead[] = [];
        let invalid = 0;
        let dupes = 0;
        for (const row of res.data) {
          const m = mapCsvRow(row);
          if (!m) {
            invalid++;
            continue;
          }
          if (seen.has(m.placeId)) {
            dupes++;
            continue;
          }
          seen.add(m.placeId);
          valid.push(m);
        }
        if (!valid.length) setError('কোনো সারিতে place_id পাওয়া যায়নি। Outscraper/Apify-র CSV-তে "place_id" বা "placeId" কলাম থাকতে হবে।');
        setPreview({ valid: valid.slice(0, MAX_ROWS), invalid, dupes });
      },
      error: (e) => setError(e.message),
    });
  }

  async function runImport() {
    if (!preview?.valid.length) return;
    setBusy(true);
    const sb = supabaseBrowser();
    try {
      const ids = preview.valid.map((v) => v.placeId);
      // আগে থেকে আছে বা "আর যোগাযোগ নয়" — বাদ
      const existing = new Set<string>();
      const blocked = new Set<string>();
      for (let i = 0; i < ids.length; i += 200) {
        const part = ids.slice(i, i + 200);
        const [a, b] = await Promise.all([sb.from('leads').select('place_id').in('place_id', part), sb.from('do_not_contact').select('place_id').in('place_id', part)]);
        if (a.error) throw a.error;
        if (b.error) throw b.error;
        (a.data ?? []).forEach((r) => existing.add(r.place_id as string));
        (b.data ?? []).forEach((r) => blocked.add(r.place_id as string));
      }
      const fresh = preview.valid.filter((v) => !existing.has(v.placeId) && !blocked.has(v.placeId));
      let created = 0;
      for (let i = 0; i < fresh.length; i += 100) {
        const part = fresh.slice(i, i + 100);
        setProgress(`${bn(i)}/${bn(fresh.length)} যোগ হচ্ছে…`);
        await sb.from('seen_places').upsert(
          part.map((p) => ({ place_id: p.placeId })),
          { onConflict: 'place_id', ignoreDuplicates: true },
        );
        const { data, error } = await sb
          .from('leads')
          .upsert(
            part.map((p) => ({ place_id: p.placeId, source: 'csv', category: category || null, area_label: label.trim() || null })),
            { onConflict: 'place_id', ignoreDuplicates: true },
          )
          .select('id, place_id');
        if (error) throw error;
        const byPlace = new Map(part.map((p) => [p.placeId, p]));
        const reqs = (data ?? []).map((l) => ({ kind: 'process_lead', lead_id: l.id, payload: { csv: byPlace.get(l.place_id as string) } }));
        if (reqs.length) {
          const r = await sb.from('work_requests').insert(reqs);
          if (r.error) throw r.error;
        }
        created += data?.length ?? 0;
      }
      setProgress(null);
      toast.show(`${bn(created)}টা নতুন লিড যোগ হয়েছে · আগে ছিল ${bn(existing.size)} · বাদ ${bn(blocked.size)} — যাচাই চলছে`);
      setPreview(null);
      setFileName('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  return (
    <>
      <PageHeader title="CSV ইমপোর্ট" subtitle="Outscraper / Apify" />
      <div className="flex flex-col gap-4">
        <Card>
          <p className="mb-3 text-sm text-slate-600">
            Outscraper বা Apify থেকে Google Maps-এর তালিকা CSV হিসেবে নামিয়ে এখানে দিন। শুধু নিজের ব্যবহারের জন্য। CSV-র নাম-ফোন শুধু যাচাইয়ের সময় লাগে, তারপর মুছে যায়।
          </p>
          <input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0])} className="w-full" />
          {fileName && <p className="mt-2 text-xs text-slate-500">{fileName}</p>}
        </Card>
        {error && <ErrorBox>{error}</ErrorBox>}
        {preview && preview.valid.length > 0 && (
          <Card>
            <p className="mb-3 text-sm">
              ঠিক আছে: <b>{bn(preview.valid.length)}</b>টা · place_id নেই: {bn(preview.invalid)} · ডুপ্লিকেট: {bn(preview.dupes)}
              {preview.valid.length >= MAX_ROWS && <span className="text-amber-700"> (একবারে সর্বোচ্চ {bn(MAX_ROWS)}টা)</span>}
            </p>
            <div className="flex flex-col gap-3">
              <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="এলাকার নাম, যেমন: উত্তরা ৭" maxLength={120} />
              <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="ক্যাটাগরি">
                <option value="">ক্যাটাগরি (ঐচ্ছিক)</option>
                {CATEGORIES.map((c) => (
                  <option key={c.type} value={c.type}>
                    {c.bn}
                  </option>
                ))}
              </select>
              <Button onClick={runImport} loading={busy}>
                {progress ?? 'ইমপোর্ট ও যাচাই শুরু'}
              </Button>
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
