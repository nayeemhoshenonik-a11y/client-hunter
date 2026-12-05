// ডেমো বিল্ড: সার্ভার ছাড়া শুধু ফাইল (GitHub Pages) — demo/build.mjs এটা বসায়

import path from 'node:path';
import type { NextConfig } from 'next';

const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
const repoRoot = path.join(__dirname, '..', '..', '..');

const nextConfig: NextConfig = {
  output: 'export',
  ...(basePath ? { basePath } : {}),
  trailingSlash: true,
  images: { unoptimized: true },
  transpilePackages: ['@ch/shared'],
  turbopack: { root: repoRoot },
  outputFileTracingRoot: repoRoot,
  poweredByHeader: false,
};

export default nextConfig;
