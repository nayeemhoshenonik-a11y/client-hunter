// কলের পর ফলাফল → স্ট্যাটাস ও পরের ফলো-আপ (গাইডের অংশ ১১)

import { addDaysAtDhakaHour } from './time';
import type { LeadStatus, Outcome } from './types';

const ORDER: Record<LeadStatus, number> = {
  new: 0,
  contacted: 1,
  replied: 2,
  meeting: 3,
  won: 4,
  lost: -1,
  skip: -1,
};

/** স্ট্যাটাস শুধু সামনে এগোয় (যোগাযোগ → উত্তর → মিটিং → ডিল), পেছনে নামে না */
export function advance(current: LeadStatus, target: LeadStatus): LeadStatus {
  if (current === 'won') return 'won';
  if (ORDER[current] < 0) return target; // বাতিল/বাদ দেওয়া লিড আবার সক্রিয় হলে
  return ORDER[target] > ORDER[current] ? target : current;
}

export const MAX_NO_ANSWER = 3;

export type OutcomeInput = {
  current: LeadStatus;
  outcome: Outcome;
  now?: Date;
  /** এই ফলাফলের আগে কতবার "ফোন ধরেনি" হয়েছে */
  noAnswerCountBefore?: number;
  /** "মিটিং ঠিক" হলে মিটিংয়ের সময় */
  meetingAt?: Date | null;
};

export type OutcomeResult = {
  status: LeadStatus;
  /** undefined = আগের ফলো-আপ যেমন আছে থাকবে; null = মুছে ফেলা */
  nextFollowupAt: Date | null | undefined;
  /** "ফোন ধরেনি" সর্বোচ্চ বার হয়ে গেছে */
  noAnswerExhausted: boolean;
};

export function applyOutcome(input: OutcomeInput): OutcomeResult {
  const now = input.now ?? new Date();
  const cur = input.current;
  switch (input.outcome) {
    case 'interested':
      return { status: advance(cur, 'replied'), nextFollowupAt: addDaysAtDhakaHour(now, 2), noAnswerExhausted: false };
    case 'meeting_set': {
      const at = input.meetingAt && input.meetingAt.getTime() > now.getTime() ? input.meetingAt : addDaysAtDhakaHour(now, 1);
      return { status: advance(cur, 'meeting'), nextFollowupAt: at, noAnswerExhausted: false };
    }
    case 'won':
      return { status: 'won', nextFollowupAt: null, noAnswerExhausted: false };
    case 'not_now':
      return { status: advance(cur, 'contacted'), nextFollowupAt: addDaysAtDhakaHour(now, 7), noAnswerExhausted: false };
    case 'no_answer': {
      const attempts = (input.noAnswerCountBefore ?? 0) + 1;
      const exhausted = attempts >= MAX_NO_ANSWER;
      return {
        status: advance(cur, 'contacted'),
        nextFollowupAt: exhausted ? null : addDaysAtDhakaHour(now, 1),
        noAnswerExhausted: exhausted,
      };
    }
    case 'no':
      return { status: cur === 'won' ? 'won' : 'lost', nextFollowupAt: null, noAnswerExhausted: false };
    case 'sent':
      return { status: advance(cur, 'contacted'), nextFollowupAt: addDaysAtDhakaHour(now, 2), noAnswerExhausted: false };
    case 'wrong_number':
    case 'note':
    default:
      return { status: cur, nextFollowupAt: undefined, noAnswerExhausted: false };
  }
}
