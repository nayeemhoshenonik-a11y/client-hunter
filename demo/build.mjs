#!/usr/bin/env node
// ডেমো বিল্ড — GitHub Pages-এ চালানোর মতো স্থির ফাইল (demo/dist)।
// আসল web অ্যাপের একটা কপি নিয়ে সার্ভার-নির্ভর অংশগুলো ডেমোর অংশ দিয়ে বদলায়; আসল অ্যাপের কোড বদলায় না।
//
//   npm run build:demo                      → /client-hunter পথের জন্য (github.io/client-hunter)
//   DEMO_BASE_PATH= npm run build:demo      → ডোমেইনের মূলে চালানোর জন্য

import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const work = path.join(here, '.build');
const app = path.join(work, 'web');
const dist = path.join(here, 'dist');
const basePath = (process.env.DEMO_BASE_PATH ?? '/client-hunter').replace(/\/+$/, '');

if (basePath && !/^\/[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(basePath)) {
  console.error(`ভুল DEMO_BASE_PATH: "${basePath}" (যেমন /client-hunter, অথবা ফাঁকা)`);
  process.exit(1);
}

const step = (m) => console.log(`\n▶ ${m}`);

step('পুরনো বিল্ড মোছা');
rmSync(work, { recursive: true, force: true });
rmSync(dist, { recursive: true, force: true });
mkdirSync(work, { recursive: true });

step('web অ্যাপের কপি');
const skip = new Set(['node_modules', '.next', 'out', '.vercel', 'tsconfig.tsbuildinfo', 'next-env.d.ts']);
cpSync(path.join(root, 'web'), app, {
  recursive: true,
  filter: (src) => {
    const name = path.basename(src);
    return !skip.has(name) && !name.startsWith('.env');
  },
});

step('সার্ভার-নির্ভর অংশ বাদ (proxy, /api) — ডেমোতে এগুলো ব্রাউজারেই চলে');
rmSync(path.join(app, 'proxy.ts'), { force: true });
rmSync(path.join(app, 'app', 'api'), { recursive: true, force: true });
rmSync(path.join(app, 'public', 'sw.js'), { force: true });

step('ডেমোর অংশ বসানো');
cpSync(path.join(here, 'src'), path.join(app, 'demo'), { recursive: true });
cpSync(path.join(here, 'overrides'), app, { recursive: true, force: true });

// Google Maps-এর বদলে OpenStreetMap
const tsconfigPath = path.join(app, 'tsconfig.json');
const tsconfig = JSON.parse(readFileSync(tsconfigPath, 'utf8'));
tsconfig.compilerOptions.paths = { ...tsconfig.compilerOptions.paths, '@vis.gl/react-google-maps': ['./demo/gmaps-shim.tsx'] };
writeFileSync(tsconfigPath, JSON.stringify(tsconfig, null, 2));

// Tailwind: কপিটা .gitignore-এ থাকায় নিজে খোঁজে না — কোন ফোল্ডার দেখবে বলে দেওয়া
const cssPath = path.join(app, 'app', 'globals.css');
const css = readFileSync(cssPath, 'utf8');
if (!css.includes("@import 'tailwindcss';")) throw new Error("globals.css-এ @import 'tailwindcss'; পাওয়া যায়নি");
writeFileSync(
  cssPath,
  css.replace("@import 'tailwindcss';", ["@import 'tailwindcss' source(none);", "@source '../app';", "@source '../components';", "@source '../lib';", "@source '../demo';"].join('\n')),
);

step(`Next.js বিল্ড (পথ: ${basePath || '/'})`);
const nextBin = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
if (!existsSync(nextBin)) {
  console.error('next পাওয়া যায়নি — আগে রিপোর মূলে npm ci চালান');
  process.exit(1);
}
const r = spawnSync(process.execPath, [nextBin, 'build'], {
  cwd: app,
  stdio: 'inherit',
  env: {
    ...process.env,
    NEXT_TELEMETRY_DISABLED: '1',
    NEXT_PUBLIC_DEMO: '1',
    NEXT_PUBLIC_BASE_PATH: basePath,
    NEXT_PUBLIC_SUPABASE_URL: 'https://demo.supabase.invalid',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: 'demo-anon-key',
    NEXT_PUBLIC_GOOGLE_MAPS_BROWSER_KEY: 'demo',
    NEXT_PUBLIC_GOOGLE_MAP_ID: 'demo',
  },
});
if (r.status !== 0) process.exit(r.status ?? 1);

step('ফল: demo/dist');
renameSync(path.join(app, 'out'), dist);
writeFileSync(path.join(dist, '.nojekyll'), '');
console.log(`\n✓ ডেমো তৈরি: ${path.relative(root, dist)}  (পথ ${basePath || '/'})`);
