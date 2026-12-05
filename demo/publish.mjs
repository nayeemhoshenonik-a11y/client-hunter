#!/usr/bin/env node
// ডেমো বানিয়ে GitHub-এর gh-pages ব্রাঞ্চে পাঠানো (GitHub Pages সেখান থেকে দেখায়)।
//   npm run publish:demo
// প্রথমবার একবার: রিপোর Settings → Pages → Source: "Deploy from a branch" → gh-pages / (root) → Save

import { cpSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const dist = path.join(here, 'dist');
const pub = path.join(here, '.publish');

const git = (args, cwd = pub) => execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'inherit'] }).toString().trim();

const remote = git(['remote', 'get-url', 'origin'], root);
const repoName = remote.replace(/\.git$/, '').split('/').pop();
const basePath = process.env.DEMO_BASE_PATH ?? `/${repoName}`;

const b = spawnSync(process.execPath, [path.join(here, 'build.mjs')], { stdio: 'inherit', env: { ...process.env, DEMO_BASE_PATH: basePath } });
if (b.status !== 0) process.exit(b.status ?? 1);
if (!existsSync(path.join(dist, 'index.html'))) throw new Error('demo/dist/index.html নেই');

rmSync(pub, { recursive: true, force: true });
cpSync(dist, pub, { recursive: true });
const commit = git(['rev-parse', '--short', 'HEAD'], root);
git(['init', '-q', '-b', 'gh-pages']);
git(['add', '-A']);
git(['-c', 'user.name=Client Hunter Demo', '-c', 'user.email=demo@users.noreply.github.com', 'commit', '-q', '-m', `ডেমো (main ${commit} থেকে)`]);
git(['remote', 'add', 'origin', remote]);
const p = spawnSync('git', ['-c', 'push.negotiate=true', 'push', '-f', 'origin', 'gh-pages'], { cwd: pub, stdio: 'inherit' });
rmSync(pub, { recursive: true, force: true });
if (p.status !== 0) process.exit(p.status ?? 1);

const owner = remote.replace(/\.git$/, '').split('/').slice(-2, -1)[0];
console.log(`\n✓ পাঠানো হয়েছে। ১–২ মিনিট পর: https://${owner?.toLowerCase()}.github.io${basePath}/`);
