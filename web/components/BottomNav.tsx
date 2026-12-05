'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cx } from './ui';

const TABS = [
  { href: '/', label: 'আজ', icon: HomeIcon, match: (p: string) => p === '/' },
  { href: '/map', label: 'ম্যাপ', icon: MapIcon, match: (p: string) => p.startsWith('/map') },
  { href: '/leads', label: 'লিড', icon: ListIcon, match: (p: string) => p.startsWith('/leads') },
  { href: '/pipeline', label: 'পাইপলাইন', icon: BoardIcon, match: (p: string) => p.startsWith('/pipeline') },
  { href: '/more', label: 'আরও', icon: MoreIcon, match: (p: string) => ['/more', '/areas', '/settings', '/import'].some((x) => p.startsWith(x)) },
];

export function BottomNav() {
  const path = usePathname() ?? '/';
  return (
    <nav className="nav-safe fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur" aria-label="প্রধান মেনু">
      <ul className="mx-auto grid max-w-xl grid-cols-5">
        {TABS.map((t) => {
          const active = t.match(path);
          const Icon = t.icon;
          return (
            <li key={t.href}>
              <Link
                href={t.href}
                className={cx('flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-medium', active ? 'text-brand-600' : 'text-slate-500')}
                aria-current={active ? 'page' : undefined}
              >
                <Icon active={active} />
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

type IconP = { active: boolean };
const sw = (a: boolean) => (a ? 2.4 : 1.8);

function HomeIcon({ active }: IconP) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw(active)} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />
    </svg>
  );
}
function MapIcon({ active }: IconP) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw(active)} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 21s-7-6.1-7-11a7 7 0 1 1 14 0c0 4.9-7 11-7 11z" />
      <circle cx="12" cy="10" r="2.5" />
    </svg>
  );
}
function ListIcon({ active }: IconP) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw(active)} strokeLinecap="round" aria-hidden>
      <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
    </svg>
  );
}
function BoardIcon({ active }: IconP) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw(active)} strokeLinejoin="round" aria-hidden>
      <rect x="3" y="4" width="5" height="16" rx="1.5" />
      <rect x="9.5" y="4" width="5" height="11" rx="1.5" />
      <rect x="16" y="4" width="5" height="7" rx="1.5" />
    </svg>
  );
}
function MoreIcon({ active }: IconP) {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw(active)} strokeLinecap="round" aria-hidden>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </svg>
  );
}
