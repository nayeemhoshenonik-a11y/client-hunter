// robots.txt মানা (গাইড: "robots.txt মানা ভালো অভ্যাস")

import { fetchPage } from './net';

type Rule = { allow: boolean; pattern: string };

const cache = new Map<string, { rules: Rule[]; at: number }>();
const TTL = 60 * 60 * 1000;
const AGENT = 'leadaudit';

export function parseRobots(text: string, agent = AGENT): Rule[] {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  let cur: { agents: string[]; rules: Rule[] } | null = null;
  let lastWasAgent = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    if (key === 'user-agent') {
      if (!cur || !lastWasAgent) {
        cur = { agents: [], rules: [] };
        groups.push(cur);
      }
      cur.agents.push(val.toLowerCase());
      lastWasAgent = true;
    } else if ((key === 'allow' || key === 'disallow') && cur) {
      lastWasAgent = false;
      if (key === 'disallow' && val === '') continue; // খালি Disallow = সব অনুমতি
      cur.rules.push({ allow: key === 'allow', pattern: val });
    } else {
      lastWasAgent = false;
    }
  }
  const specific = groups.filter((g) => g.agents.some((a) => a !== '*' && agent.includes(a)));
  const chosen = specific.length ? specific : groups.filter((g) => g.agents.includes('*'));
  return chosen.flatMap((g) => g.rules);
}

function patternToRegex(p: string): RegExp {
  const anchored = p.endsWith('$');
  const body = (anchored ? p.slice(0, -1) : p)
    .split('*')
    .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp('^' + body + (anchored ? '$' : ''));
}

/** দীর্ঘতম মিলের নিয়ম জেতে; সমান হলে Allow */
export function isAllowedByRules(rules: Rule[], pathWithQuery: string): boolean {
  let best: Rule | null = null;
  for (const r of rules) {
    if (!r.pattern) continue;
    if (patternToRegex(r.pattern).test(pathWithQuery)) {
      if (!best || r.pattern.length > best.pattern.length || (r.pattern.length === best.pattern.length && r.allow)) best = r;
    }
  }
  return best ? best.allow : true;
}

export async function isAllowed(url: string, signal?: AbortSignal): Promise<boolean> {
  const u = new URL(url);
  const origin = u.origin;
  let entry = cache.get(origin);
  if (!entry || Date.now() - entry.at > TTL) {
    let rules: Rule[] = [];
    try {
      const res = await fetchPage(`${origin}/robots.txt`, { timeoutMs: 10_000, signal });
      if (res.status >= 200 && res.status < 300 && !/<html/i.test(res.body.slice(0, 500))) rules = parseRobots(res.body);
    } catch {
      rules = []; // robots.txt না পেলে সব অনুমতি
    }
    entry = { rules, at: Date.now() };
    cache.set(origin, entry);
    if (cache.size > 2000) cache.delete(cache.keys().next().value!);
  }
  return isAllowedByRules(entry.rules, u.pathname + u.search);
}
