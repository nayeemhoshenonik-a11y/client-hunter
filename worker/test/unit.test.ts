import { describe, expect, it } from 'vitest';
import { contactPages, decodeCfEmail, extractContacts } from '../src/lib/contacts';
import { decodeEntities, looksParkedOrDead, pageTitle, visibleText } from '../src/lib/html';
import { isAllowedByRules, parseRobots } from '../src/lib/robots';
import { isPrivateIp } from '../src/lib/net';
import { copyrightYear, detectBooking, detectOrder, isGoogleProfileHost, isSocialHost } from '../src/lib/audit';
import { pgConnection } from '../src/db';
import { setConfigForTests } from '../src/config';
import { auditSite } from '../src/lib/audit';
import { BlockedUrlError, closeNet, fetchPage } from '../src/lib/net';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { rmSync, writeFileSync } from 'node:fs';

describe('html', () => {
  it('extracts visible text without scripts/styles', () => {
    const html = `<html><head><title>Kacchi &amp; Co</title><style>.a{}</style><script>var x="01712345678"</script></head>
      <body><!-- 01811111111 --><p>Call&nbsp;us &copy; 2021</p><noscript>no</noscript></body></html>`;
    expect(visibleText(html)).toBe('Kacchi & Co Call us © 2021');
    expect(pageTitle(html)).toBe('Kacchi & Co');
    expect(decodeEntities('a&#64;b&#x2E;com')).toBe('a@b.com');
  });
  it('detects parked/placeholder pages but not normal pages', () => {
    expect(looksParkedOrDead('This domain is for sale! Contact us', null)).toBe(true);
    expect(looksParkedOrDead('Coming soon', 'Coming Soon')).toBe(true);
    expect(looksParkedOrDead('x'.repeat(900) + ' new menu coming soon', 'Restaurant')).toBe(false);
    expect(looksParkedOrDead('See how it works! Order now', 'Shop')).toBe(false);
    expect(looksParkedOrDead('', 'Index of /')).toBe(true);
  });
});

const cf = (s: string, key = 0x2a) =>
  key.toString(16).padStart(2, '0') + [...s].map((ch) => (ch.charCodeAt(0) ^ key).toString(16).padStart(2, '0')).join('');

describe('contacts', () => {
  it('finds emails, phones, whatsapp, social links', () => {
    const html = `
      <a href="mailto:Info@KacchiGhor.com?subject=hi">Email</a>
      <p>Hotline: ০১৭১২-৩৪৫৬৭৮ or 01811 223344</p>
      <a href="tel:+8801911223344">Call</a>
      <a href="https://wa.me/8801711000000?text=hi">WhatsApp</a>
      <a href="https://api.whatsapp.com/send?phone=8801722000000">WA2</a>
      <a href="https://www.facebook.com/kacchighor/">FB</a>
      <a href="https://m.facebook.com/sharer/sharer.php?u=x">share</a>
      <a href="https://facebook.com/profile.php?id=12345&ref=x">FB2</a>
      <a href="https://instagram.com/kacchighor">IG</a>
      <img src="logo@2x.png"> sales@example.com test@sentry.io
      <span class="__cf_email__" data-cfemail="${cf('orders@kacchighor.com')}">[email protected]</span>
      contact (at) kacchighor (dot) com`;
    const c = extractContacts(html);
    expect(c.emails.sort()).toEqual(['contact@kacchighor.com', 'info@kacchighor.com', 'orders@kacchighor.com']);
    expect(c.emails).toContain('contact@kacchighor.com');
    expect(c.emails.some((e) => e.includes('example'))).toBe(false);
    expect(c.emails.some((e) => e.includes('sentry'))).toBe(false);
    expect(c.phones.sort()).toEqual(['8801712345678', '8801811223344', '8801911223344']);
    expect(c.whatsapp.sort()).toEqual(['8801711000000', '8801722000000']);
    expect(c.facebook).toContain('https://www.facebook.com/kacchighor');
    expect(c.facebook).toContain('https://www.facebook.com/profile.php?id=12345');
    expect(c.facebook.some((f) => f.includes('sharer'))).toBe(false);
    expect(c.instagram).toEqual(['https://www.instagram.com/kacchighor']);
  });
  it('decodes cloudflare emails', () => {
    expect(decodeCfEmail(cf('hello@shop.com.bd'))).toBe('hello@shop.com.bd');
    expect(decodeCfEmail('zz')).toBeNull();
  });
  it('contact pages only on same site, max 3', () => {
    const html = `<a href="/contact">C</a><a href="about-us.html">A</a><a href="https://other.com/contact">X</a>
      <a href="/contact#map">dup</a><a href="/যোগাযোগ">বাংলা</a><a href="/find-us">F</a><a href="/brochure-contact.pdf">pdf</a>`;
    const pages = contactPages(html, 'https://www.shop.com/');
    expect(pages).toEqual(['https://www.shop.com/contact', 'https://www.shop.com/about-us.html', 'https://www.shop.com/%E0%A6%AF%E0%A7%8B%E0%A6%97%E0%A6%BE%E0%A6%AF%E0%A7%8B%E0%A6%97']);
  });
});

describe('robots', () => {
  const txt = `User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /admin\nDisallow: /private*.html$\nAllow: /admin/public\n`;
  it('uses * group for our bot', () => {
    const rules = parseRobots(txt);
    expect(isAllowedByRules(rules, '/')).toBe(true);
    expect(isAllowedByRules(rules, '/admin/x')).toBe(false);
    expect(isAllowedByRules(rules, '/admin/public/page')).toBe(true);
    expect(isAllowedByRules(rules, '/private-1.html')).toBe(false);
    expect(isAllowedByRules(rules, '/private-1.html?x')).toBe(true);
  });
  it('specific group wins and empty disallow allows all', () => {
    expect(isAllowedByRules(parseRobots('User-agent: LeadAudit\nDisallow: /\nUser-agent: *\nDisallow:'), '/')).toBe(false);
    expect(isAllowedByRules(parseRobots('User-agent: *\nDisallow:'), '/anything')).toBe(true);
  });
});

describe('net safety', () => {
  it('flags private and metadata addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '::1', 'fd00::1', '::ffff:127.0.0.1', '100.64.0.1']) {
      expect(isPrivateIp(ip), ip).toBe(true);
    }
    for (const ip of ['8.8.8.8', '103.4.145.2', '2606:4700::6810:84e5']) expect(isPrivateIp(ip), ip).toBe(false);
  });
});

describe('audit helpers', () => {
  it('social & google profile hosts', () => {
    expect(isSocialHost('www.facebook.com')).toBe(true);
    expect(isSocialHost('m.facebook.com')).toBe(true);
    expect(isSocialHost('linktr.ee')).toBe(true);
    expect(isSocialHost('daraz.com.bd')).toBe(true);
    expect(isSocialHost('kacchighor.com')).toBe(false);
    expect(isSocialHost('notfacebook.com')).toBe(false);
    expect(isGoogleProfileHost('kacchi.business.site')).toBe(true);
    expect(isGoogleProfileHost('g.page')).toBe(true);
    expect(isGoogleProfileHost('www.google.com')).toBe(true);
    expect(isGoogleProfileHost('google-shop.com')).toBe(false);
  });
  it('copyright year', () => {
    const now = new Date('2026-12-05');
    expect(copyrightYear('© 2019 Kacchi', now)).toBe(2019);
    expect(copyrightYear('Copyright © 2018 - 2021 all rights', now)).toBe(2021);
    expect(copyrightYear('কপিরাইট © ২০২০', now)).toBe(2020);
    expect(copyrightYear('(c) 1890 nope', now)).toBeNull();
    expect(copyrightYear('no year', now)).toBeNull();
  });
  it('order & booking', () => {
    expect(detectOrder('Order Now and enjoy')).toBe(true);
    expect(detectOrder('আজই অর্ডার করুন')).toBe(true);
    expect(detectOrder('our story')).toBe(false);
    expect(detectBooking('ডাক্তারের সিরিয়াল নিন')).toBe(true);
    expect(detectBooking('Book a table')).toBe(true);
    expect(detectBooking('Bookshelf')).toBe(false);
  });
});

describe('db ssl', () => {
  it('strips sslmode and picks ssl options', () => {
    const r = pgConnection('postgresql://u:p@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=require');
    expect(r.connectionString).not.toContain('sslmode');
    expect(r.ssl).toEqual({ rejectUnauthorized: false });
    expect(pgConnection('postgres://postgres@127.0.0.1:5432/x').ssl).toBe(false);
    expect(pgConnection('postgres://u@db.example.com/x?sslmode=disable').ssl).toBe(false);
  });

  it('accepts the CA certificate as a file path or as pasted text (Railway)', () => {
    const url = 'postgresql://u:p@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres';
    const pem = '-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----';
    // লেখা সরাসরি, আর এক লাইনে "\n" দিয়ে পেস্ট করা — দুটোই একই ফল
    expect(pgConnection(url, pem).ssl).toEqual({ rejectUnauthorized: true, ca: pem });
    expect(pgConnection(url, `  ${pem.replace(/\n/g, '\\n')}  `).ssl).toEqual({ rejectUnauthorized: true, ca: pem });
    // ফাইলের পথ
    const file = path.join(os.tmpdir(), `ch-ca-${process.pid}.crt`);
    writeFileSync(file, pem);
    try {
      expect(pgConnection(url, file).ssl).toEqual({ rejectUnauthorized: true, ca: pem });
    } finally {
      rmSync(file, { force: true });
    }
    // ফাঁকা মান = সার্টিফিকেট নেই; ভুল পথ = পরিষ্কার বার্তা
    expect(pgConnection(url, '').ssl).toEqual({ rejectUnauthorized: false });
    expect(() => pgConnection(url, '/nope/missing.crt')).toThrow(/DATABASE_CA_CERT/);
  });
});

describe('crawler refuses internal addresses (SSRF)', () => {
  it('blocks private IPs, localhost names and names that resolve to private IPs', async () => {
    setConfigForTests({ CRAWL_ALLOW_PRIVATE: false, DISABLE_BROWSER: true });
    // একটা আসল লোকাল সার্ভার — যদি ব্লক না হতো, এটা সাড়া দিত
    const server = http.createServer((_req, res) => res.end('<html>secret 01712345678</html>'));
    await new Promise<void>((r) => server.listen(8080, '127.0.0.1', () => r()));
    try {
      expect((await auditSite('http://127.0.0.1:8080/')).note).toBe('blocked_url');
      expect((await auditSite('http://localhost:8080/')).note).toBe('blocked_url');
      expect((await auditSite('http://169.254.169.254/latest/meta-data/')).note).toBe('blocked_url');
      expect((await auditSite('http://[::1]:8080/')).note).toBe('blocked_url');
      expect((await auditSite('ftp://example.com/')).site_status).toBe('broken');
      // নাম দিয়ে (DNS → 127.0.0.1): সংযোগের মুহূর্তে আটকায়
      const host = os.hostname();
      await expect(fetchPage(`http://${host}:8080/`)).rejects.toThrow();
      const r = await auditSite(`http://${host}:8080/`);
      expect(r.site_status).toBe('broken');
      expect(r.contacts.phones).toEqual([]);
      await expect(fetchPage('http://127.0.0.1:8080/')).rejects.toBeInstanceOf(BlockedUrlError);
    } finally {
      server.close();
      await closeNet();
    }
  });
});
