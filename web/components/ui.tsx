'use client';

import Link from 'next/link';
import { enToBnDigits, scoreBand, SITE_LABELS, STATUS_LABELS, type LeadStatus, type SiteStatus } from '@ch/shared';

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'success' | 'whatsapp';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
};

const VARIANTS: Record<NonNullable<BtnProps['variant']>, string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700 disabled:bg-brand-500/50',
  secondary: 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-50 disabled:opacity-50',
  danger: 'bg-red-600 text-white hover:bg-red-700 disabled:opacity-50',
  ghost: 'text-brand-700 hover:bg-brand-50 disabled:opacity-50',
  success: 'bg-emerald-600 text-white hover:bg-emerald-700 disabled:opacity-50',
  whatsapp: 'bg-[#25D366] text-white hover:brightness-95 disabled:opacity-50',
};
const SIZES = { sm: 'min-h-9 px-3 text-sm', md: 'min-h-11 px-4 text-base', lg: 'min-h-14 px-5 text-lg' };

export function Button({ variant = 'primary', size = 'md', loading, className, children, disabled, ...rest }: BtnProps) {
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition active:scale-[0.98]',
        VARIANTS[variant],
        SIZES[size],
        className,
      )}
    >
      {loading && <Spinner small />}
      {children}
    </button>
  );
}

export function LinkButton({
  href,
  variant = 'primary',
  size = 'md',
  className,
  children,
  external,
  onClick,
}: {
  href: string;
  variant?: BtnProps['variant'];
  size?: BtnProps['size'];
  className?: string;
  children: React.ReactNode;
  external?: boolean;
  onClick?: (e: React.MouseEvent<HTMLAnchorElement>) => void;
}) {
  const cls = cx(
    'inline-flex items-center justify-center gap-2 rounded-xl font-semibold transition active:scale-[0.98]',
    VARIANTS[variant ?? 'primary'],
    SIZES[size ?? 'md'],
    className,
  );
  if (external || /^(tel:|mailto:|https?:)/.test(href)) {
    return (
      <a href={href} className={cls} onClick={onClick} {...(/^https?:/.test(href) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={cls} onClick={onClick}>
      {children}
    </Link>
  );
}

export function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return <section className={cx('rounded-2xl border border-slate-200 bg-white p-4 shadow-sm', className)}>{children}</section>;
}

export function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <h2 className="text-base font-bold text-slate-800">{children}</h2>
      {right}
    </div>
  );
}

export function Spinner({ small }: { small?: boolean }) {
  return (
    <span
      className={cx('inline-block animate-spin rounded-full border-2 border-current border-t-transparent', small ? 'h-4 w-4' : 'h-6 w-6')}
      aria-label="লোড হচ্ছে"
    />
  );
}

export function Loading({ text = 'লোড হচ্ছে…' }: { text?: string }) {
  return (
    <div className="flex items-center justify-center gap-3 py-10 text-slate-500">
      <Spinner /> {text}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-slate-500">{children}</div>;
}

export function ErrorBox({ children }: { children: React.ReactNode }) {
  return <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{children}</div>;
}

export function bn(n: number | string | null | undefined): string {
  if (n === null || n === undefined || n === '') return '—';
  return enToBnDigits(n);
}

export function ScoreBadge({ score, hot, warm }: { score: number | null | undefined; hot?: number; warm?: number }) {
  const band = scoreBand(score, hot, warm);
  const cls =
    band === 'hot' ? 'bg-red-600 text-white' : band === 'warm' ? 'bg-amber-400 text-amber-950' : band === 'cold' ? 'bg-slate-200 text-slate-700' : 'bg-slate-100 text-slate-400';
  return (
    <span className={cx('inline-flex min-w-11 items-center justify-center rounded-lg px-2 py-1 text-sm font-bold', cls)} title="লিড স্কোর">
      {score == null ? '—' : bn(score)}
    </span>
  );
}

const SITE_CLS: Record<SiteStatus, string> = {
  none: 'bg-red-50 text-red-700 border-red-200',
  social_only: 'bg-orange-50 text-orange-700 border-orange-200',
  broken: 'bg-red-50 text-red-700 border-red-200',
  ok: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  unknown: 'bg-slate-50 text-slate-600 border-slate-200',
};

export function SiteBadge({ status }: { status: SiteStatus | null | undefined }) {
  if (!status) return <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-500">যাচাই চলছে…</span>;
  return <span className={cx('rounded-md border px-2 py-0.5 text-xs font-medium', SITE_CLS[status])}>{SITE_LABELS[status]}</span>;
}

const STATUS_CLS: Record<LeadStatus, string> = {
  new: 'bg-brand-50 text-brand-700',
  contacted: 'bg-sky-50 text-sky-700',
  replied: 'bg-violet-50 text-violet-700',
  meeting: 'bg-amber-50 text-amber-800',
  won: 'bg-emerald-100 text-emerald-800',
  lost: 'bg-slate-100 text-slate-600',
  skip: 'bg-slate-100 text-slate-500',
};

export function StatusBadge({ status }: { status: LeadStatus }) {
  return <span className={cx('rounded-md px-2 py-0.5 text-xs font-semibold', STATUS_CLS[status])}>{STATUS_LABELS[status]}</span>;
}

/** Google-এর তথ্য ম্যাপ ছাড়া দেখালে উৎস জানানো বাধ্যতামূলক */
export function GoogleAttribution({ className }: { className?: string }) {
  return (
    <span className={cx('text-[11px] text-slate-500', className)} translate="no">
      তথ্যসূত্র: <span style={{ fontFamily: 'Roboto, Arial, sans-serif' }}>Google Maps</span>
    </span>
  );
}

export function PageHeader({ title, subtitle, right }: { title: string; subtitle?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <header className="sticky top-0 z-30 -mx-4 mb-3 flex items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/95 px-4 py-3 backdrop-blur">
      <div className="min-w-0">
        <h1 className="truncate text-lg font-bold">{title}</h1>
        {subtitle && <div className="truncate text-xs text-slate-500">{subtitle}</div>}
      </div>
      {right}
    </header>
  );
}
