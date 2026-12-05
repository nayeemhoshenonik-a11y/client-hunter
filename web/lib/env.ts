// ব্রাউজারে যায় শুধু NEXT_PUBLIC_ গুলো (Next.js বিল্ডের সময় বসিয়ে দেয় — তাই সরাসরি process.env.X লিখতে হয়)

export const PUBLIC_ENV = {
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
  supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
  mapsBrowserKey: process.env.NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY ?? '',
  mapId: process.env.NEXT_PUBLIC_GOOGLE_MAP_ID ?? '',
};

export function missingPublicEnv(): string[] {
  const m: string[] = [];
  if (!PUBLIC_ENV.supabaseUrl) m.push('NEXT_PUBLIC_SUPABASE_URL');
  if (!PUBLIC_ENV.supabaseAnonKey) m.push('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  return m;
}
