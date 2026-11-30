import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');

test('mutation API не используют raw SQL и закрывают внутреннюю загрузку', async () => {
  const [category, ingest, topup, leads, buy] = await Promise.all([
    read('src/app/api/admin/category/route.ts'),
    read('src/app/api/ingest/route.ts'),
    read('src/app/api/topup/route.ts'),
    read('src/app/api/leads/route.ts'),
    read('src/app/api/buy-lead/route.ts'),
  ]);
  for (const source of [category, leads, buy]) {
    assert.doesNotMatch(source, /\$queryRawUnsafe|\$executeRawUnsafe/);
  }
  assert.match(category, /prisma\.\$transaction/);
  assert.match(category, /tx\.category\.update/);
  assert.match(ingest, /process\.env\.INGEST_SECRET/);
  assert.match(ingest, /status:\s*401/);
  assert.match(topup, /status:\s*501/);
  assert.doesNotMatch(topup, /amount|increment/);
  assert.match(leads, /redactContactInfo/);
  assert.doesNotMatch(buy, /request\.json\(\)[\s\S]{0,100}userId/);
});

test('тестовый блок админки требует роль администратора, origin и возвращает реальные статусы', async () => {
  const { loadTs } = await import('./helpers/load-ts.mjs');
  let admin = false;
  let sameOrigin = true;
  let aiVerdict = { title: 'Электрик', category: 'electric', city: 'Москва', budget: '', score: 90, isSpam: false, categoryMatched: true };
  let createdLeads = [];

  const leadDisplay = loadTs('src/lib/lead-display.ts', {});
  const leadContent = loadTs('src/lib/lead-content.ts', { './lead-display.ts': leadDisplay });
  const leadIdentity = loadTs('src/lib/lead-identity.ts', { './lead-content.ts': leadContent });
  const leadTitle = loadTs('src/lib/lead-title.ts', { './lead-display.ts': leadDisplay });

  const route = loadTs('src/app/api/admin/ingest-test/route.ts', {
    'next/server': { NextResponse: { json: (body, init) => Response.json(body, init) } },
    '@/lib/auth/admin-guard': { adminGuard: async () => admin ? null : Response.json({ error: 'Forbidden' }, { status: 403 }) },
    '@/lib/same-app-origin': { isSameAppOrigin: () => sameOrigin },
    '@/lib/bounded-json': { readBoundedJson: req => req.json() },
    '@/lib/application-theme': loadTs('src/lib/application-theme.ts', {}),
    '@/lib/publication-policy': loadTs('src/lib/publication-policy.ts', {}),
    '@/lib/lead-content': leadContent,
    '@/lib/lead-identity': leadIdentity,
    '@/lib/lead-media': loadTs('src/lib/lead-media.ts', {}),
    '@/lib/lead-title': leadTitle,
    '@/lib/prisma': {
      prisma: {
        setting: { findUnique: async () => null },
        category: { findUnique: async ({ where }) => where.slug === 'electric' ? { id: 'cat-1', name: 'Электрика', leadPrice: 150, ttlMinutes: 1440 } : null },
        lead: { findUnique: async () => null, create: async ({ data }) => ({ id: 'pub-1', title: data.title }) },
      },
    },
    '@/services/ai': { aiService: { processLead: async () => aiVerdict } },
    '@/services/bot-outbox': {
      LeadContactRequiredError: class LeadContactRequiredError extends Error {},
      createLeadWithDeliveries: async (data) => { createdLeads.push(data); return { id: 'lead-1', title: data.title }; },
    },
  });

  const makeReq = (body) => new Request('https://app.example/api/admin/ingest-test', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://app.example' },
    body: JSON.stringify(body),
  });

  assert.equal((await route.POST(makeReq({ rawText: 'тест' }))).status, 403);
  admin = true;
  sameOrigin = false;
  assert.equal((await route.POST(makeReq({ rawText: 'тест' }))).status, 403);
  sameOrigin = true;

  const okRes = await route.POST(makeReq({ rawText: 'Нужен электрик +79991234567' }));
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.equal(okJson.status, 'success');
  assert.equal(okJson.category, 'Электрика');
  assert.equal(createdLeads.length, 1);

  aiVerdict = { ...aiVerdict, isSpam: true };
  const spamRes = await route.POST(makeReq({ rawText: 'Спам' }));
  assert.equal((await spamRes.json()).reason, 'spam');
  assert.equal(createdLeads.length, 1);
});
