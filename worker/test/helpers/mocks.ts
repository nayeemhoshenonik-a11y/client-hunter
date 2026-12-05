// টেস্টের নকল সার্ভার: Google Places, PageSpeed, Anthropic API আর কয়েকটা নমুনা ওয়েবসাইট
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export type Handler = (req: http.IncomingMessage, body: string, res: http.ServerResponse) => void | Promise<void>;

export async function serve(handler: Handler): Promise<{ port: number; url: string; close: () => Promise<void> }> {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      Promise.resolve(handler(req, body, res)).catch((e) => {
        res.statusCode = 500;
        res.end(String(e));
      });
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

export function json(res: http.ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(data));
}

export function html(res: http.ServerResponse, body: string, status = 200, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...headers });
  res.end(body);
}

export const SAMPLE_BRIEF = {
  summary: 'জনপ্রিয় কাচ্চির দোকান, ওয়েবসাইট নেই',
  weaknesses: [{ point: 'ওয়েবসাইট নেই', evidence: 'website.status = none', impact: 'Google-এ খুঁজে অর্ডার দিতে পারে না' }],
  talking_points: ['অনলাইন মেনু ও অর্ডার', 'Google-এ নিজের সাইট'],
  opening_line_call: 'আসসালামু আলাইকুম, আমি নাঈম, ওয়েবসাইট বানাই। আপনাদের ১২০টা রিভিউ, ৪.৫ রেটিং দেখলাম, দারুণ!',
  whatsapp_message: 'আসসালামু আলাইকুম! আপনাদের রিভিউ দেখে মুগ্ধ হলাম...',
  objections: [{ objection: 'ফেসবুক পেজ তো আছে', answer: 'পেজ থাকুক; ওয়েবসাইট পেজের সঙ্গে কাজ করবে' }],
  suggested_package: 'মেনু + অনলাইন অর্ডার + Google লোকেশন',
  next_step: 'WhatsApp-এ নমুনা পাঠানো',
  confidence: 'High',
};
