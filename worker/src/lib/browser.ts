// JavaScript-নির্ভর সাইট পড়ার জন্য হেডলেস Chromium (একটা ব্রাউজার, প্রতি পাতায় আলাদা কনটেক্সট)

import dns from 'node:dns/promises';
import type { Browser } from 'playwright';
import { config } from '../config';
import { log } from '../log';
import { assertCrawlableUrl, isPrivateIp, USER_AGENT, semaphore } from './net';

let browserPromise: Promise<Browser> | null = null;
let launchFailedAt = 0; // চালু না হলে ১০ মিনিট আর চেষ্টা নয় (লগ ভরে না যায়, কাজও ধীর না হয়)
const limit = semaphore(2); // একসঙ্গে সর্বোচ্চ ২টা পাতা (মেমরি বাঁচাতে)

async function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = (async () => {
      const { chromium } = await import('playwright');
      const b = await chromium.launch({
        headless: true,
        args: ['--disable-dev-shm-usage', '--no-sandbox'],
        ...(config().CHROMIUM_PATH ? { executablePath: config().CHROMIUM_PATH } : {}),
      });
      b.on('disconnected', () => {
        browserPromise = null;
      });
      return b;
    })().catch((e) => {
      browserPromise = null;
      throw e;
    });
  }
  return browserPromise;
}

const hostOk = new Map<string, boolean>();
async function hostIsPublic(host: string): Promise<boolean> {
  if (config().CRAWL_ALLOW_PRIVATE) return true;
  const cached = hostOk.get(host);
  if (cached !== undefined) return cached;
  let ok = false;
  try {
    const addrs = await dns.lookup(host, { all: true });
    ok = addrs.length > 0 && addrs.every((a) => !isPrivateIp(a.address));
  } catch {
    ok = false;
  }
  hostOk.set(host, ok);
  if (hostOk.size > 5000) hostOk.clear();
  return ok;
}

/** পাতাটা ব্রাউজারে খুলে রেন্ডার হওয়া HTML; ব্যর্থ হলে null */
export async function renderHtml(url: string): Promise<{ html: string; finalUrl: string; status: number } | null> {
  if (config().DISABLE_BROWSER) return null;
  if (launchFailedAt && Date.now() - launchFailedAt < 10 * 60_000) return null;
  assertCrawlableUrl(url);
  return limit(async () => {
    let browser: Browser;
    try {
      browser = await getBrowser();
    } catch (e) {
      launchFailedAt = Date.now();
      log.warn(
        'playwright launch failed — চালান: cd worker && sudo npx playwright install-deps chromium && npx playwright install chromium',
        { error: (e as Error).message.slice(0, 300) },
      );
      return null;
    }
    launchFailedAt = 0;
    const context = await browser.newContext({ userAgent: USER_AGENT, javaScriptEnabled: true, ignoreHTTPSErrors: false });
    try {
      const page = await context.newPage();
      // প্রতিটি অনুরোধ যাচাই: প্রাইভেট আইপি নিষেধ; ছবি/ভিডিও/ফন্ট বাদ (দ্রুত ও কম ডেটা)
      await page.route('**/*', async (route) => {
        const req = route.request();
        const type = req.resourceType();
        if (['image', 'media', 'font'].includes(type)) return route.abort();
        try {
          const u = new URL(req.url());
          if (u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
          if (!['http:', 'https:'].includes(u.protocol)) return route.abort();
          if (!(await hostIsPublic(u.hostname))) return route.abort();
          return route.continue();
        } catch {
          return route.abort();
        }
      });
      let status = 0;
      try {
        const resp = await page.goto(url, { waitUntil: 'networkidle', timeout: 30_000 });
        status = resp?.status() ?? 0;
      } catch {
        // networkidle না হলেও যা লোড হয়েছে তা নেওয়া
        await page.waitForLoadState('domcontentloaded', { timeout: 5_000 }).catch(() => {});
      }
      const html = await page.content();
      const finalUrl = page.url();
      if (!(await hostIsPublic(new URL(finalUrl).hostname))) return null;
      return { html: html.slice(0, 3 * 1024 * 1024), finalUrl, status };
    } catch (e) {
      log.warn('render failed', { url, error: (e as Error).message });
      return null;
    } finally {
      await context.close().catch(() => {});
    }
  });
}

export async function closeBrowser(): Promise<void> {
  if (browserPromise) {
    const p = browserPromise;
    browserPromise = null;
    try {
      await (await p).close();
    } catch {
      /* ignore */
    }
  }
}
