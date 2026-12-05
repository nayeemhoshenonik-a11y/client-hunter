// HTML থেকে দৃশ্যমান লেখা বের করা (স্ক্রিপ্ট/স্টাইল বাদ, এনটিটি ডিকোড)

const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
  reg: '®',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  commat: '@',
  period: '.',
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

/** দৃশ্যমান লেখা (স্ক্রিপ্ট, স্টাইল, noscript, টেমপ্লেট, কমেন্ট বাদ) */
export function visibleText(html: string): string {
  const stripped = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntities(stripped).replace(/\s+/g, ' ').trim();
}

/** সব href মান (এনটিটি ডিকোড করা) */
export function hrefs(html: string): string[] {
  const out: string[] = [];
  for (const m of html.matchAll(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
    const v = (m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (v) out.push(decodeEntities(v));
  }
  return out;
}

export function pageTitle(html: string): string | null {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return m ? decodeEntities(m[1]!).replace(/\s+/g, ' ').trim().slice(0, 200) || null : null;
}

/** পার্ক করা / মেয়াদোত্তীর্ণ / সাসপেন্ড ডোমেইন বা "শীঘ্রই আসছে" পাতা — কার্যত সাইট নেই */
export function looksParkedOrDead(text: string, title: string | null): boolean {
  const t = `${title ?? ''} ${text.slice(0, 4000)}`.toLowerCase();
  // নিশ্চিত সংকেত: পাতার যেকোনো জায়গায়
  const strong =
    /(this domain (is|may be) for sale|buy this domain|this domain has expired|domain (name )?has expired|account (has been )?suspended|this account has been suspended|parked (free|domain)|domain parking|hugedomains|sedo domain parking|future home of something quite cool|apache2 (ubuntu|debian) default page|welcome to nginx!|default web site page|cpanel - default web site)/i;
  if (strong.test(t)) return true;
  if (/^index of \//i.test((title ?? '').trim())) return true;
  // দুর্বল সংকেত: শুধু যখন পুরো পাতাটাই ছোট একটা নোটিশ
  const weak = /(coming soon|under construction|site is under maintenance|website is under maintenance|launching soon)/i;
  return text.length < 800 && weak.test(t);
}
