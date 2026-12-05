// ঢাকার সময় (UTC+6, বাংলাদেশে ডেলাইট সেভিং নেই)

const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** ঢাকার সময়ে আজকের দিনের শুরু (UTC Date হিসেবে) */
export function startOfDayDhaka(now: Date = new Date()): Date {
  const local = now.getTime() + DHAKA_OFFSET_MS;
  const startLocal = Math.floor(local / DAY_MS) * DAY_MS;
  return new Date(startLocal - DHAKA_OFFSET_MS);
}

export function endOfDayDhaka(now: Date = new Date()): Date {
  return new Date(startOfDayDhaka(now).getTime() + DAY_MS - 1);
}

/** ঢাকার সময়ে এই মাসের শুরু */
export function startOfMonthDhaka(now: Date = new Date()): Date {
  const local = new Date(now.getTime() + DHAKA_OFFSET_MS);
  const startLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1);
  return new Date(startLocal - DHAKA_OFFSET_MS);
}

/** ঢাকার তারিখ "YYYY-MM-DD" */
export function dhakaDateString(now: Date = new Date()): string {
  return new Date(now.getTime() + DHAKA_OFFSET_MS).toISOString().slice(0, 10);
}

/** n দিন পর, ঢাকার সময় নির্দিষ্ট ঘণ্টায় (ডিফল্ট সকাল ১০টা) */
export function addDaysAtDhakaHour(now: Date, days: number, hour = 10): Date {
  const start = startOfDayDhaka(now).getTime();
  return new Date(start + days * DAY_MS + hour * 60 * 60 * 1000);
}

/** দেখানোর জন্য: ঢাকার সময়ে তারিখ ও সময় */
export function formatDhaka(iso: string | Date | null | undefined, withTime = true): string {
  if (!iso) return '';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('bn-BD', {
    timeZone: 'Asia/Dhaka',
    day: 'numeric',
    month: 'short',
    ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}),
  }).format(d);
}
