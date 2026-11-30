import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './helpers/load-ts.mjs';
import * as contacts from '../src/lib/redact-contact.ts';
import * as titles from '../src/lib/lead-title.ts';
import * as content from '../src/lib/lead-content.ts';
import * as engagement from '../src/lib/lead-engagement.ts';

class AuthenticationError extends Error {}
const next = { NextResponse: { json: (body, init) => Response.json(body, init) } };
const themeSettings = loadTs('src/lib/application-theme.ts', {});
const publicationPolicy = loadTs('src/lib/publication-policy.ts', {});

test('лента открывает контакты только явно бесплатной публикации, старый лид остаётся закрытым', async () => {
  const rows = ['PUBLIC', 'CONTACT', undefined].map((accessMode, index) => ({
    id: `row-${index}`, title: `Материал ${index}`, rawText: `Материал ${index}\nКонтакт +79991234567`, phone: '+79991234567',
    category: { slug: 'sport', name: 'Спорт' }, allowContactless: true, accessMode, price: 0, sourceChat: 'https://max.ru/private',
  }));
  const route = loadTs('src/app/api/leads/route.ts', {
    '@/lib/lead-engagement': engagement,
    '@/lib/application-theme': themeSettings, '@/lib/publication-policy': publicationPolicy,
    'next/server': next,
    '@/lib/auth/current-user': { AuthenticationError, requireCurrentUser: async () => ({ id: 'reader' }) },
    '@/lib/prisma': { prisma: { setting: { findUnique: async () => null }, lead: { findMany: async () => rows } } },
    '@/lib/redact-contact': contacts, '@/lib/lead-title': titles, '@/lib/lead-content': content,
  });
  const response = await route.GET(new Request('https://app.example/api/leads'));
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.match(body[0].rawText, /79991234567/);
  for (const row of body.slice(1)) {
    assert.doesNotMatch(row.rawText, /79991234567/);
    assert.equal(row.phone, null);
  }
  assert.ok(body.every(row => row.sourceChat === null));
});

test('лента новостей читает только публичную тему и удаляет контакты, сохраняя фото и статистику', async () => {
  const text = 'RT на русском\nRT на русском\nВ городе открылась новая выставка\nТелефон: +7 999 123-45-67\nКонтакты (ссылки): https://max.ru/channel';
  const news = {
    id: 'news-post', rawText: text, title: 'RT на русском', category: { slug: 'other', name: 'Другое' },
    accessMode: 'PUBLIC', publicationTheme: 'news', phone: '+79991234567',
    media: [{ id: 'photo', mimeType: 'image/png' }],
    sourceEngagement: { body: text, show: true, reactions: [{ count: '17', emoji: '👍' }], views: '8,1К', time: '16:17' },
  };
  const legacy = { ...news, id: 'legacy', publicationTheme: null, accessMode: 'CONTACT' };
  const route = loadTs('src/app/api/leads/route.ts', {
    'next/server': next,
    '@/lib/auth/current-user': { AuthenticationError, requireCurrentUser: async () => ({ id: 'reader' }) },
    '@/lib/prisma': { prisma: {
      setting: { findUnique: async () => ({ value: 'news' }) },
      lead: { findMany: async ({ where }) => {
        assert.equal(where.accessMode, 'PUBLIC');
        assert.equal(where.publicationTheme, 'news');
        return [legacy, news].filter(lead => lead.accessMode === where.accessMode && lead.publicationTheme === where.publicationTheme);
      } },
    } },
    '@/lib/lead-engagement': engagement, '@/lib/application-theme': themeSettings, '@/lib/publication-policy': publicationPolicy,
    '@/lib/redact-contact': contacts, '@/lib/lead-title': titles, '@/lib/lead-content': content,
  });
  const response = await route.GET(new Request('https://app.example/api/leads'));
  assert.equal(response.headers.get('X-Application-Theme'), 'news');
  const rows = await response.json();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].rawText, 'В городе открылась новая выставка');
  assert.equal(rows[0].title, rows[0].rawText);
  assert.equal(rows[0].phone, null);
  assert.deepEqual(rows[0].media, news.media);
  assert.deepEqual(rows[0].sourceEngagement, { ...news.sourceEngagement, body: '' });
});

test('отключение реакций у рубрики скрывает смайлики в ленте, сохраняя просмотры и время', async () => {
  const news = {
    id: 'news-hidden-reactions',
    rawText: 'Важная новость города',
    title: 'Важная новость города',
    category: { slug: 'city', name: 'Город', showReactions: false },
    accessMode: 'PUBLIC',
    publicationTheme: 'news',
    phone: null,
    media: [],
    sourceEngagement: {
      body: 'Важная новость города',
      show: true,
      reactions: [{ count: '432', emoji: '👍' }, { count: '103', emoji: '😂' }],
      views: '56,7K',
      time: '13:58',
    },
  };
  const route = loadTs('src/app/api/leads/route.ts', {
    'next/server': next,
    '@/lib/auth/current-user': { AuthenticationError, requireCurrentUser: async () => ({ id: 'reader' }) },
    '@/lib/prisma': { prisma: { setting: { findUnique: async () => ({ value: 'news' }) }, lead: { findMany: async () => [news] } } },
    '@/lib/lead-engagement': engagement,
    '@/lib/application-theme': themeSettings,
    '@/lib/publication-policy': publicationPolicy,
    '@/lib/redact-contact': contacts,
    '@/lib/lead-title': titles,
    '@/lib/lead-content': content,
  });
  const response = await route.GET(new Request('https://app.example/api/leads'));
  assert.equal(response.status, 200);
  const rows = await response.json();
  assert.deepEqual(rows[0].sourceEngagement.reactions, []);
  assert.equal(rows[0].sourceEngagement.views, '56,7K');
  assert.equal(rows[0].sourceEngagement.time, '13:58');
});

test('прямой запрос покупки бесплатной публикации не меняет баланс, статус и покупки', async () => {
  let unexpected = 0;
  const tx = {
    purchase: { findFirst: async () => null },
    lead: { findUnique: async () => ({ id: 'news', status: 'NEW', accessMode: 'PUBLIC' }) },
  };
  const route = loadTs('src/app/api/buy-lead/route.ts', {
    'next/server': next, '@prisma/client': { Prisma: { TransactionIsolationLevel: { Serializable: 'Serializable' } } },
    '@/lib/auth/current-user': { AuthenticationError, requireCurrentUser: async () => ({ id: 'reader' }) },
    '@/lib/money': { kopecksToRubles: value => value / 100, rublesToKopecks: value => { unexpected++; return value * 100; } },
    '@/lib/prisma': { prisma: { $transaction: operation => operation(tx) } },
    '@/services/bot-outbox': { enqueuePurchaseDelivery: async () => { unexpected++; } },
    '@/lib/legal': { hasCurrentLegalAcceptance: async () => true },
  });
  const response = await route.POST(new Request('https://app.example/api/buy-lead', { method: 'POST', body: JSON.stringify({ leadId: 'news' }) }));
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, 'PUBLICATION_NOT_PURCHASABLE');
  assert.equal(unexpected, 0);
});

test('платная тема показывает только свои лиды и не подтягивает старые категории без темы', async () => {
  const leads = [
    {
      id: 'job-1', rawText: 'Требуется грузчик +79991234567', title: 'Грузчик',
      category: { id: 'c1', slug: 'jobs-gruzchiki', name: 'Грузчики', theme: 'jobs' },
      accessMode: 'CONTACT', publicationTheme: 'jobs', phone: '+79991234567', media: [],
    },
    {
      id: 'legacy-news', rawText: 'Музыканты шоу-бизнес +79991234567', title: 'Музыканты',
      category: { id: 'c2', slug: 'culture', name: 'Культура и шоу-бизнес', theme: null },
      accessMode: 'CONTACT', publicationTheme: null, phone: '+79991234567', media: [],
    },
  ];
  const matchesCondition = (lead, condition) => {
    if (condition.OR) return condition.OR.some(item => matchesCondition(lead, item));
    if (Object.hasOwn(condition, 'publicationTheme') && lead.publicationTheme !== condition.publicationTheme) return false;
    if (condition.category?.is) return condition.category.is.theme === lead.category.theme;
    return true;
  };
  const route = loadTs('src/app/api/leads/route.ts', {
    'next/server': next,
    '@/lib/auth/current-user': { AuthenticationError, requireCurrentUser: async () => ({ id: 'reader' }) },
    '@/lib/prisma': { prisma: {
      setting: { findUnique: async () => ({ value: 'jobs' }) },
      lead: { findMany: async ({ where }) => leads.filter(lead =>
        lead.accessMode === where.accessMode && (where.AND ?? []).every(cond => matchesCondition(lead, cond)),
      ) },
    } },
    '@/lib/lead-engagement': engagement, '@/lib/application-theme': themeSettings,
    '@/lib/publication-policy': publicationPolicy, '@/lib/redact-contact': contacts,
    '@/lib/lead-title': titles, '@/lib/lead-content': content,
  });
  const response = await route.GET(new Request('https://app.example/api/leads'));
  assert.equal(response.status, 200);
  const rows = await response.json();
  assert.deepEqual(rows.map(row => row.id), ['job-1']);
});
