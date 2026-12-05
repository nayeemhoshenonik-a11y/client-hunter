// ক্লায়েন্ট হান্টার ওয়ার্কার — pg-boss কাজের সারি + সাপ্তাহিক শিডিউল
// চালান: npm run build -w worker && npm run start -w worker   (সার্ভারে pm2 দিয়ে সবসময় চালু রাখুন)

import { PgBoss, type Job } from 'pg-boss';
import { config, loadConfig } from './config';
import { closeDb, db, pgConnection } from './db';
import { startDispatcher } from './dispatcher';
import { closeBrowser } from './lib/browser';
import { closeNet } from './lib/net';
import { briefJob } from './jobs/brief';
import { rewriteJob } from './jobs/rewrite';
import { dailyCleanup } from './jobs/cleanup';
import { processLeadJob } from './jobs/process-lead';
import { scanAreaJob, searchJob, weeklyScan } from './jobs/search';
import { errMsg, log } from './log';
import { Q, QUEUE_OPTIONS, setBoss, type BriefData, type ProcessLeadData, type RewriteData, type ScanAreaData, type SearchData } from './queues';

export async function startWorker(): Promise<() => Promise<void>> {
  const c = config();
  // ডেটাবেস সংযোগ পরীক্ষা ও মাইগ্রেশন চালানো হয়েছে কি না
  try {
    await db().query('select 1 from public.app_settings limit 1');
  } catch (e) {
    throw new Error(`ডেটাবেসে সংযোগ বা টেবিল পাওয়া যায়নি: ${errMsg(e)}\nSupabase SQL Editor-এ supabase/migrations/001_init.sql চালিয়েছেন কি?`);
  }

  const conn = pgConnection(c.DATABASE_URL, c.DATABASE_CA_CERT);
  const boss = new PgBoss({ connectionString: conn.connectionString, ssl: conn.ssl, max: 4, application_name: 'client-hunter-boss' });
  boss.on('error', (e: unknown) => log.error('pg-boss error', { error: errMsg(e) }));
  await boss.start();
  setBoss(boss);

  for (const [name, opts] of Object.entries(QUEUE_OPTIONS)) {
    const existing = await boss.getQueue(name);
    if (!existing) await boss.createQueue(name, opts);
    else await boss.updateQueue(name, opts);
  }

  const limit = (n: keyof typeof QUEUE_OPTIONS) => QUEUE_OPTIONS[n].retryLimit ?? 2;

  await boss.work<SearchData>(Q.search, { localConcurrency: 1 }, async ([job]: Job<SearchData>[]) =>
    searchJob(job!.data, job!.retryCount, limit(Q.search), job!.signal),
  );
  await boss.work<ScanAreaData>(Q.scanArea, { localConcurrency: 1 }, async ([job]: Job<ScanAreaData>[]) =>
    scanAreaJob(job!.data, job!.retryCount, limit(Q.scanArea), job!.signal),
  );
  await boss.work<ProcessLeadData>(Q.processLead, { localConcurrency: c.WORKER_CONCURRENCY }, async ([job]: Job<ProcessLeadData>[]) =>
    processLeadJob(job!.data, job!.retryCount, limit(Q.processLead), job!.signal),
  );
  await boss.work<BriefData>(Q.brief, { localConcurrency: 2 }, async ([job]: Job<BriefData>[]) =>
    briefJob(job!.data, job!.retryCount, limit(Q.brief), job!.signal),
  );
  await boss.work<RewriteData>(Q.rewrite, { localConcurrency: 2 }, async ([job]: Job<RewriteData>[]) =>
    rewriteJob(job!.data, job!.retryCount, limit(Q.rewrite)),
  );
  await boss.work(Q.weeklyScan, { localConcurrency: 1 }, async ([job]: Job<object>[]) => weeklyScan(job!.signal));
  await boss.work(Q.cleanup, { localConcurrency: 1 }, async () => dailyCleanup());

  if (!c.DISABLE_SCHEDULES) {
    // প্রতি শুক্রবার রাত ৩টায় (ঢাকা সময়) স্ক্যান, প্রতিদিন ভোর ৪টায় ক্লিনআপ।
    // সার্ভার বন্ধ থাকায় সময়টা পেরিয়ে গেলে চালু হওয়ার পর একবার চলবে।
    await boss.schedule(Q.weeklyScan, '0 3 * * 5', null, { tz: 'Asia/Dhaka', missed: 'once' });
    await boss.schedule(Q.cleanup, '0 4 * * *', null, { tz: 'Asia/Dhaka', missed: 'once' });
  }

  const stopDispatcher = startDispatcher(c.DISPATCH_INTERVAL_MS);
  log.info('worker started', { concurrency: c.WORKER_CONCURRENCY, browser: !c.DISABLE_BROWSER });

  return async () => {
    log.info('worker stopping…');
    await stopDispatcher();
    await boss.stop({ graceful: true, timeout: 30_000 }).catch((e: unknown) => log.warn('boss stop', { error: errMsg(e) }));
    setBoss(null);
    await closeBrowser();
    await closeNet();
    await closeDb();
    log.info('worker stopped');
  };
}

// সরাসরি চালালে (টেস্টে import করলে নয়)
const isMain = process.argv[1] && /index\.(ts|js)$/.test(process.argv[1]);
if (isMain) {
  try {
    loadConfig();
  } catch (e) {
    console.error(errMsg(e));
    process.exit(1);
  }
  process.on('unhandledRejection', (e) => log.error('unhandledRejection', { error: errMsg(e) }));
  startWorker()
    .then((stop) => {
      let stopping = false;
      const shutdown = async (sig: string) => {
        if (stopping) return;
        stopping = true;
        log.info(`received ${sig}`);
        await stop();
        process.exit(0);
      };
      process.on('SIGINT', () => void shutdown('SIGINT'));
      process.on('SIGTERM', () => void shutdown('SIGTERM'));
    })
    .catch((e) => {
      log.error('worker failed to start', { error: errMsg(e) });
      process.exit(1);
    });
}
