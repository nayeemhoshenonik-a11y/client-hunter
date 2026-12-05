// pg-boss কাজের সারি ও তাদের নিয়ম

import type { PgBoss, Queue } from 'pg-boss';

export const Q = {
  search: 'search',
  scanArea: 'scan-area',
  processLead: 'process-lead',
  brief: 'brief',
  rewrite: 'rewrite-message',
  weeklyScan: 'weekly-scan',
  cleanup: 'cleanup',
} as const;

export type QueueName = (typeof Q)[keyof typeof Q];

export const QUEUE_OPTIONS: Record<QueueName, Omit<Queue, 'name'>> = {
  // ম্যাপে খোঁজা: বড় এলাকায় ৮৫টা পর্যন্ত খোঁজ লাগতে পারে
  [Q.search]: { policy: 'standard', retryLimit: 2, retryDelay: 15, retryBackoff: true, expireInSeconds: 900, deleteAfterSeconds: 3 * 86400 },
  [Q.scanArea]: { policy: 'standard', retryLimit: 2, retryDelay: 60, retryBackoff: true, expireInSeconds: 1800, deleteAfterSeconds: 3 * 86400 },
  // একই লিড একসঙ্গে দুবার নয় (singletonKey = leadId): stately = সর্বোচ্চ ১টা অপেক্ষায় + ১টা চলমান
  [Q.processLead]: { policy: 'stately', retryLimit: 3, retryDelay: 30, retryBackoff: true, retryDelayMax: 1800, expireInSeconds: 600, deleteAfterSeconds: 3 * 86400 },
  [Q.brief]: { policy: 'stately', retryLimit: 2, retryDelay: 20, retryBackoff: true, expireInSeconds: 300, deleteAfterSeconds: 3 * 86400 },
  [Q.rewrite]: { policy: 'stately', retryLimit: 1, retryDelay: 15, expireInSeconds: 120, deleteAfterSeconds: 3 * 86400 },
  [Q.weeklyScan]: { policy: 'singleton', retryLimit: 1, retryDelay: 600, expireInSeconds: 3 * 3600, deleteAfterSeconds: 14 * 86400 },
  [Q.cleanup]: { policy: 'singleton', retryLimit: 2, retryDelay: 300, expireInSeconds: 600, deleteAfterSeconds: 14 * 86400 },
};

let bossRef: PgBoss | null = null;

export function setBoss(b: PgBoss | null): void {
  bossRef = b;
}

export function boss(): PgBoss {
  if (!bossRef) throw new Error('pg-boss not started');
  return bossRef;
}

export type ProcessLeadData = { leadId: string; requestId?: string; isNewBusiness?: boolean };
export type BriefData = { leadId: string; requestId?: string; useWebSearch?: boolean };
export type SearchData = { requestId: string };
export type RewriteData = { leadId: string; requestId?: string };
export type ScanAreaData = { areaId: string; requestId?: string };

export async function enqueueProcessLead(d: ProcessLeadData, startAfter?: Date): Promise<string | null> {
  return boss().send(Q.processLead, d, { singletonKey: d.leadId, ...(startAfter ? { startAfter } : {}) });
}

export async function enqueueBrief(d: BriefData): Promise<string | null> {
  return boss().send(Q.brief, d, { singletonKey: d.leadId });
}
