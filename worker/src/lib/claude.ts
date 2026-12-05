// Claude API দিয়ে ব্রিফ লেখা — গাইডের অংশ ১০
// ওয়েব সার্চ ছাড়া: structured outputs (JSON নিশ্চিত)। ওয়েব সার্চসহ: লেখা থেকে JSON, ব্যর্থ হলে সার্চ ছাড়া আবার।

import Anthropic from '@anthropic-ai/sdk';
import type { MessageParam, Message } from '@anthropic-ai/sdk/resources/messages';
import { BRIEF_JSON_SCHEMA, CLAUDE_MODELS, claudeCostUsd, parseBrief, briefSchema, type Brief, type BriefFacts } from '@ch/shared';
import { BRIEF_SYSTEM_PROMPT } from './prompts';

let client: Anthropic | null = null;
function anthropic(): Anthropic {
  // ANTHROPIC_API_KEY (আর টেস্টে ANTHROPIC_BASE_URL) env থেকে নেয়
  if (!client) client = new Anthropic({ maxRetries: 3, timeout: 180_000 });
  return client;
}

export function resetClaudeClientForTests(): void {
  client = null;
}

export class NonRetryableError extends Error {}

export type BriefResult = {
  brief: Brief;
  costUsd: number;
  model: string;
  inputTokens: number;
  outputTokens: number;
  webSearches: number;
};

function userContent(facts: BriefFacts): string {
  return `ব্যবসার তথ্য:\n${JSON.stringify(facts, null, 2)}`;
}

type Totals = { input: number; output: number; cacheRead: number; cacheWrite: number; searches: number };

function addUsage(t: Totals, m: Message): void {
  t.input += m.usage.input_tokens;
  t.output += m.usage.output_tokens;
  t.cacheRead += m.usage.cache_read_input_tokens ?? 0;
  t.cacheWrite += m.usage.cache_creation_input_tokens ?? 0;
  t.searches += m.usage.server_tool_use?.web_search_requests ?? 0;
}

function textOf(m: Message): string {
  return m.content
    .filter((b): b is Extract<typeof b, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('');
}

async function structuredCall(model: string, system: string, facts: BriefFacts, t: Totals): Promise<Brief> {
  const msg = await anthropic().messages.create({
    model,
    max_tokens: 3000,
    system,
    messages: [{ role: 'user', content: userContent(facts) }],
    output_config: { format: { type: 'json_schema', schema: BRIEF_JSON_SCHEMA as unknown as Record<string, unknown> } },
  });
  addUsage(t, msg);
  if (msg.stop_reason === 'refusal') throw new NonRetryableError('AI ব্রিফ লিখতে রাজি হয়নি (refusal)');
  if (msg.stop_reason === 'max_tokens') throw new Error('ব্রিফ অসম্পূর্ণ (max_tokens)');
  const raw = JSON.parse(textOf(msg)) as Record<string, unknown>;
  if (typeof raw.confidence === 'string') raw.confidence = raw.confidence.toLowerCase();
  return briefSchema.parse(raw);
}

async function webSearchCall(model: string, system: string, facts: BriefFacts, t: Totals): Promise<Brief> {
  const messages: MessageParam[] = [{ role: 'user', content: userContent(facts) }];
  let final: Message | null = null;
  // দীর্ঘ সার্চে API pause_turn দিতে পারে — তখন একই বার্তা ফেরত পাঠিয়ে চালিয়ে যাওয়া
  for (let i = 0; i < 4; i++) {
    const msg = await anthropic().messages.create({
      model,
      max_tokens: 3000,
      system,
      messages,
      tools: [
        {
          type: 'web_search_20250305',
          name: 'web_search',
          max_uses: 3,
          user_location: { type: 'approximate', country: 'BD', timezone: 'Asia/Dhaka' },
        },
      ],
    });
    addUsage(t, msg);
    if (msg.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: msg.content });
      continue;
    }
    final = msg;
    break;
  }
  if (!final) throw new Error('web search did not finish');
  if (final.stop_reason === 'refusal') throw new NonRetryableError('AI ব্রিফ লিখতে রাজি হয়নি (refusal)');
  return parseBrief(textOf(final));
}

export async function writeBrief(
  facts: BriefFacts,
  opts: { useWebSearch?: boolean; systemPrompt?: string | null; model?: string } = {},
): Promise<BriefResult> {
  const model = opts.model ?? CLAUDE_MODELS.brief;
  const system = opts.systemPrompt?.trim() || BRIEF_SYSTEM_PROMPT;
  const t: Totals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, searches: 0 };
  let brief: Brief;
  try {
    if (opts.useWebSearch) {
      try {
        brief = await webSearchCall(model, system, facts, t);
      } catch (e) {
        if (e instanceof NonRetryableError) throw e;
        if (e instanceof Anthropic.APIError) throw e;
        // JSON পার্স না হলে: সার্চ ছাড়া structured output দিয়ে আবার
        brief = await structuredCall(model, system, facts, t);
      }
    } else {
      brief = await structuredCall(model, system, facts, t);
    }
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      throw new NonRetryableError('Claude API কী ভুল বা অনুমতি নেই — ANTHROPIC_API_KEY দেখুন');
    }
    if (e instanceof Anthropic.BadRequestError && /credit|billing|balance/i.test(e.message)) {
      throw new NonRetryableError('Claude Console-এ ক্রেডিট শেষ — ক্রেডিট যোগ করুন');
    }
    throw e;
  }
  const costUsd = claudeCostUsd(model, {
    input_tokens: t.input,
    output_tokens: t.output,
    cache_read_input_tokens: t.cacheRead,
    cache_creation_input_tokens: t.cacheWrite,
    server_tool_use: { web_search_requests: t.searches },
  });
  return { brief, costUsd, model, inputTokens: t.input, outputTokens: t.output, webSearches: t.searches };
}

// ---------- ছোট WhatsApp বার্তা নতুন করে লেখা (Haiku 5.5 — গাইডের অংশ ১০) ----------
// প্রতিটি বার্তা আলাদা রাখলে WhatsApp নম্বর ব্লকের ঝুঁকি কমে (গাইডের অংশ ১১)।

export const REWRITE_SYSTEM_PROMPT = `তুমি একজন বাংলাদেশি ওয়েবসাইট ডিজাইনারের সহকারী। তোমাকে একটা লোকাল ব্যবসার জন্য লেখা প্রথম WhatsApp বার্তা আর ব্রিফের মূল তথ্য দেওয়া হবে।
কাজ: একই কথা রেখে বার্তাটা নতুনভাবে লেখো, যাতে আগের বার্তার হুবহু কপি না হয়।
নিয়ম:
1. শুধু দেওয়া তথ্য; নতুন সংখ্যা, রিভিউ বা দাবি বানাবে না।
2. ভাষা বাংলা, ভদ্র ও আন্তরিক; ৫০–৮০ শব্দ; কোনো চাপ বা অতিরঞ্জন নয়।
3. শুরুর বাক্য আগেরটা থেকে আলাদা; শেষে ছোট একটা প্রশ্ন (যেমন নমুনা পাঠাব কি না)।
4. দাম বলবে না। ডিজাইনারের নাম থাকলে ব্যবহার করবে; পোর্টফোলিও লিংক থাকলে একবার দেবে, না থাকলে কোনো লিংক নয়।
শুধু JSON: {"message": "..."}`;

const REWRITE_SCHEMA = {
  type: 'object',
  properties: { message: { type: 'string' } },
  required: ['message'],
  additionalProperties: false,
} as const;

export type RewriteInput = {
  previous_message: string;
  summary: string;
  weaknesses: string[];
  designer: { name: string; portfolio: string };
};

export async function rewriteWhatsApp(input: RewriteInput, model: string = CLAUDE_MODELS.small): Promise<{ message: string; costUsd: number; model: string }> {
  let msg: Message;
  try {
    msg = await anthropic().messages.create({
      model,
      max_tokens: 800,
      system: REWRITE_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: JSON.stringify(input, null, 2) }],
      output_config: { format: { type: 'json_schema', schema: REWRITE_SCHEMA as unknown as Record<string, unknown> } },
    });
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      throw new NonRetryableError('Claude API কী ভুল বা অনুমতি নেই — ANTHROPIC_API_KEY দেখুন');
    }
    throw e;
  }
  if (msg.stop_reason === 'refusal') throw new NonRetryableError('AI বার্তা লিখতে রাজি হয়নি');
  const parsed = JSON.parse(textOf(msg)) as { message?: unknown };
  const message = typeof parsed.message === 'string' ? parsed.message.trim() : '';
  if (message.length < 20) throw new Error('বার্তা খুব ছোট বা খালি');
  const costUsd = claudeCostUsd(model, {
    input_tokens: msg.usage.input_tokens,
    output_tokens: msg.usage.output_tokens,
    cache_read_input_tokens: msg.usage.cache_read_input_tokens,
    cache_creation_input_tokens: msg.usage.cache_creation_input_tokens,
  });
  return { message: message.slice(0, 2000), costUsd, model };
}
