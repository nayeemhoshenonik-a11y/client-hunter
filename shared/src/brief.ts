// AI ক্লায়েন্ট ব্রিফের কাঠামো (গাইডের অংশ ১০) — briefs.content-এ জমা হয়

import { z } from 'zod';

export const briefSchema = z.object({
  summary: z.string(),
  weaknesses: z.array(z.object({ point: z.string(), evidence: z.string(), impact: z.string() })),
  talking_points: z.array(z.string()),
  opening_line_call: z.string(),
  whatsapp_message: z.string(),
  objections: z.array(z.object({ objection: z.string(), answer: z.string() })),
  suggested_package: z.string(),
  next_step: z.string(),
  confidence: z.enum(['high', 'medium', 'low']),
});

export type Brief = z.infer<typeof briefSchema>;

/** Claude structured outputs-এর জন্য JSON Schema (সব অবজেক্টে additionalProperties: false) */
export const BRIEF_JSON_SCHEMA = {
  type: 'object',
  properties: {
    summary: { type: 'string', description: 'এক লাইনে ব্যবসাটা কেমন' },
    weaknesses: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          point: { type: 'string' },
          evidence: { type: 'string', description: 'কোন ফিল্ড বা কোন রিভিউ থেকে' },
          impact: { type: 'string', description: 'ব্যবসার ভাষায় প্রভাব' },
        },
        required: ['point', 'evidence', 'impact'],
        additionalProperties: false,
      },
    },
    talking_points: { type: 'array', items: { type: 'string' }, description: 'অগ্রাধিকার ক্রমে' },
    opening_line_call: { type: 'string' },
    whatsapp_message: { type: 'string' },
    objections: {
      type: 'array',
      items: {
        type: 'object',
        properties: { objection: { type: 'string' }, answer: { type: 'string' } },
        required: ['objection', 'answer'],
        additionalProperties: false,
      },
    },
    suggested_package: { type: 'string' },
    next_step: { type: 'string' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
  },
  required: [
    'summary',
    'weaknesses',
    'talking_points',
    'opening_line_call',
    'whatsapp_message',
    'objections',
    'suggested_package',
    'next_step',
    'confidence',
  ],
  additionalProperties: false,
} as const;

/** মডেলের লেখা থেকে JSON বের করে যাচাই করা; confidence-এর বড়-ছোট হাতের অক্ষর মেলানো */
export function parseBrief(text: string): Brief {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('ব্রিফে JSON পাওয়া যায়নি');
  const raw = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
  if (typeof raw.confidence === 'string') raw.confidence = raw.confidence.toLowerCase().trim();
  return briefSchema.parse(raw);
}

/** AI-কে যা দেওয়া হবে (গাইডের ইনপুট JSON) */
export type BriefFacts = {
  name: string;
  category: string;
  area: string;
  rating: number | null;
  reviews_count: number | null;
  website: { status: string; url: string | null };
  mobile_score: number | null;
  has_ssl: boolean | null;
  copyright_year: number | null;
  has_online_order: boolean | null;
  has_booking: boolean | null;
  phone_available: boolean;
  is_new_business: boolean;
  score: number | null;
  score_reasons: Record<string, number>;
  designer: { name: string; portfolio: string };
};
