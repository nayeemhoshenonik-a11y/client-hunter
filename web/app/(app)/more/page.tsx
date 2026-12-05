import Link from 'next/link';
import { PageHeader } from '@/components/ui';
import { SignOutButton } from '@/components/SignOutButton';

const ITEMS = [
  { href: '/areas', title: 'সেভ করা এলাকা', desc: 'সাপ্তাহিক স্ক্যান ও নতুন ব্যবসা অ্যালার্ট' },
  { href: '/import', title: 'CSV ইমপোর্ট', desc: 'Outscraper/Apify থেকে বড় এলাকার তালিকা' },
  { href: '/settings', title: 'সেটিংস', desc: 'নাম, পোর্টফোলিও, স্কোর, AI প্রম্পট, খরচের সীমা' },
  { href: '/leads?status=skip', title: 'বাদ দেওয়া লিড', desc: 'চেইন, বন্ধ, আর-যোগাযোগ-নয়' },
  { href: '/leads?status=won', title: 'ডিল হওয়া ক্লায়েন্ট', desc: 'যাদের সঙ্গে কাজ হয়েছে' },
];

export default function MorePage() {
  return (
    <>
      <PageHeader title="আরও" />
      <ul className="flex flex-col gap-2">
        {ITEMS.map((i) => (
          <li key={i.href}>
            <Link href={i.href} className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm active:bg-slate-50">
              <span>
                <span className="block font-semibold">{i.title}</span>
                <span className="text-sm text-slate-500">{i.desc}</span>
              </span>
              <span className="text-slate-300">›</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="mt-6 flex justify-center">
        <SignOutButton />
      </div>
    </>
  );
}
