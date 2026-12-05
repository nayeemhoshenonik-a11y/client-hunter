export const dynamic = 'force-static';

export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-3 p-6 text-center">
      <div className="text-5xl" aria-hidden>
        📶
      </div>
      <h1 className="text-xl font-bold">ইন্টারনেট সংযোগ নেই</h1>
      <p className="text-slate-600">নেট চালু হলে আবার চেষ্টা করুন। লিড ও ব্রিফ নিরাপত্তার জন্য ফোনে জমা রাখা হয় না।</p>
    </main>
  );
}
