import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './helpers/load-ts.mjs';
import * as contacts from '../src/lib/redact-contact.ts';
import * as titles from '../src/lib/lead-title.ts';
import * as content from '../src/lib/lead-content.ts';
import * as engagement from '../src/lib/lead-engagement.ts';
import { readBoundedJson } from '../src/lib/bounded-json.ts';
import { readNewsFeedCache, writeNewsFeedCache } from '../src/lib/news-feed-cache.ts';

class AuthenticationError extends Error {}
const next = { NextResponse: { json: (body, init) => Response.json(body, init) } };
const themeSettings = loadTs('src/lib/application-theme.ts', {});
const publicationPolicy = loadTs('src/lib/publication-policy.ts', {});
const savedPublications = loadTs('src/lib/saved-publications.ts', { '@/lib/prisma': { prisma: {} } });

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
    media: [{ id: 'photo', mimeType: 'image/png' }], expiresAt: new Date('2026-12-01T18:00:00Z'),
    sourceEngagement: { body: text, show: true, reactions: [{ count: '17', emoji: '👍' }], views: '8,1К', time: '16:17' },
  };
  const legacy = { ...news, id: 'legacy', publicationTheme: null, accessMode: 'CONTACT' };
  const route = loadTs('src/app/api/leads/route.ts', {
    'next/server': next,
    '@/lib/auth/current-user': { AuthenticationError, requireCurrentUser: async () => ({ id: 'reader' }) },
    '@/lib/prisma': { prisma: {
      setting: { findUnique: async () => ({ value: 'news' }) },
      savedNews: { findMany: async ({ where }) => {
        assert.deepEqual(where, { userId: 'reader', leadId: { in: ['news-post'] } });
        return [{ leadId: 'news-post', publicationTheme: 'news' }];
      } },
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
  assert.equal(rows[0].isNewsSaved, true);
  assert.equal(rows[0].expiresAt, '2026-12-01T18:00:00.000Z');
  assert.deepEqual(rows[0].media, news.media);
  assert.deepEqual(rows[0].sourceEngagement, { ...news.sourceEngagement, body: '' });
});

test('кеш вкладки отдаёт только действующие новости этого пользователя и очищается после пустой выдачи', t => {
  const entries = new Map();
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    sessionStorage: {
      getItem: key => entries.get(key),
      setItem: (key, value) => entries.set(key, value),
      removeItem: key => entries.delete(key),
    },
  } });
  t.after(() => {
    if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor);
    else delete globalThis.window;
  });
  const started = Date.parse('2026-12-01T10:00:00Z');
  let now = started;
  t.mock.method(Date, 'now', () => now);
  const news = { id: '1', publicationTheme: 'news', accessMode: 'PUBLIC', title: 'Новости', rawText: 'Содержание', expiresAt: null };
  const expiring = { ...news, id: '2', expiresAt: '2026-12-01T10:01:00Z' };
  writeNewsFeedCache('reader', [news, expiring, { ...news, accessMode: 'CONTACT' }, { ...news, publicationTheme: 'events' }]);
  assert.deepEqual(readNewsFeedCache('reader'), [news, expiring]);
  assert.deepEqual(readNewsFeedCache('another'), []);
  now += 60_000;
  assert.deepEqual(readNewsFeedCache('reader'), [news]);
  now = started + 30 * 60_000;
  assert.deepEqual(readNewsFeedCache('reader'), []);
  writeNewsFeedCache('reader', [news]);
  writeNewsFeedCache('reader', []);
  assert.equal(entries.size, 0);
});

test('все рубрики идут по времени, копия новости уступает карточке из «Спорта» с тем же видимым текстом', async () => {
  const sportsText = 'Хоккейная сборная встретится с командой из Казани в финале турнира.';
  const entry = (id, name, slug, hours, text, extras = {}) => ({
    id, categoryId: slug, category: { name, slug }, rawText: text, title: text,
    accessMode: 'PUBLIC', publicationTheme: 'news', publishedAt: new Date(`2026-12-01T${hours}:00:00Z`),
    ...extras,
  });
  const copy = entry('copy', 'Разное', 'other-news', '16', 'Лента первого источника', {
    sourceEngagement: { body: sportsText.slice(0, -1), show: true },
    media: [{ id: 'rink', mimeType: 'image/png' }],
  });
  const news = [
    copy,
    entry('politics', 'Политика', 'politics', '15', 'В парламенте утвердили новый бюджет'),
    entry('sport', 'Спорт', 'sport', '14', 'Лента второго источника', { sourceEngagement: { body: sportsText, show: true } }),
    entry('other', 'Разное', 'other-news', '13', 'В городе встретили первый снег'),
  ];
  const route = loadTs('src/app/api/leads/route.ts', {
    'next/server': next,
    '@/lib/auth/current-user': { AuthenticationError, requireCurrentUser: async () => ({ id: 'reader' }) },
    '@/lib/prisma': { prisma: {
      setting: { findUnique: async () => ({ value: 'news' }) },
      lead: { findMany: async ({ where }) => news.filter(row => !where.categoryId || row.categoryId === where.categoryId) },
      savedNews: { findMany: async () => [] },
    } },
    '@/lib/lead-engagement': engagement, '@/lib/application-theme': themeSettings, '@/lib/publication-policy': publicationPolicy,
    '@/lib/redact-contact': contacts, '@/lib/lead-title': titles, '@/lib/lead-content': content,
  });
  const response = await route.GET(new Request('https://app.example/api/leads?categoryId=all'));
  const items = await response.json();
  assert.deepEqual(items.map(row => row.category.name), ['Политика', 'Спорт', 'Разное']);
  assert.equal(items[1].rawText, sportsText);
  assert.deepEqual(items[1].media, copy.media);
  const filtered = await route.GET(new Request('https://app.example/api/leads?categoryId=sport'));
  assert.deepEqual((await filtered.json()).map(row => row.id), ['sport']);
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
    '@/lib/prisma': { prisma: { setting: { findUnique: async () => ({ value: 'news' }) }, lead: { findMany: async () => [news] }, savedNews: { findMany: async () => [] } } },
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
  assert.equal(rows[0].isNewsSaved, false);
});

test('личные закладки сохраняют очищенную новость после истечения срока и скрывают её после удаления администратором', async () => {
  const records = new Map();
  const leadId = 'c0d8c51c-739c-4004-a179-9834a0f75bfc';
  const url = 'https://app.example/api/saved-news';
  const publishedAt = new Date('2026-11-30T12:00:00Z');
  const photo = { id: 'photo', mimeType: 'image/png' };
  let userId = 'first';
  let active = true;
  let moderated = false;
  let publicationTheme = 'news';
  const route = loadTs('src/app/api/saved-news/route.ts', {
    'next/server': next,
    '@/lib/auth/current-user': { AuthenticationError, requireCurrentUser: async () => ({ id: userId }) },
    '@/lib/bounded-json': { readBoundedJson }, '@/lib/lead-engagement': engagement,
    '@/lib/publication-policy': publicationPolicy, '@/lib/saved-publications': savedPublications,
    '@/lib/redact-contact': contacts, '@/lib/lead-title': titles,
    '@/lib/same-app-origin': { isSameAppOrigin: request => request.headers.get('origin') === 'https://app.example' },
    '@/lib/prisma': { prisma: {
      lead: {
        findFirst: async ({ where }) => {
          assert.equal(where.id, leadId);
          assert.equal(where.accessMode, 'PUBLIC');
          assert.equal(where.publicationTheme, publicationTheme);
          assert.equal(where.deletedAt, null);
          return active ? { title: 'Выставка', rawText: 'В городе открылась выставка\nТелефон +7 999 123-45-67', city: 'Москва', publishedAt, category: { name: 'Город' } } : null;
        },
        findMany: async () => active ? [{ id: leadId, accessMode: 'PUBLIC', publicationTheme, deletedAt: null, expiresAt: null, media: [photo] }] : [],
      },
      leadDeletion: { findMany: async () => moderated ? [{ id: leadId }] : [] },
      savedNews: {
        createMany: async ({ data, skipDuplicates }) => {
          assert.equal(skipDuplicates, true);
          const key = `${data.userId}_${data.leadId}_${data.publicationTheme}`;
          if (!records.has(key)) records.set(key, { ...data, savedAt: publishedAt });
        },
        findMany: async ({ where }) => [...records.values()].filter(row => row.userId === where.userId && row.publicationTheme === where.publicationTheme),
        deleteMany: async ({ where }) => records.delete(`${where.userId}_${where.leadId}_${where.publicationTheme}`),
      },
    } },
  });
  const themeUrl = (theme) => theme === 'news' ? url : `${url}?theme=${theme}`;
  const change = (saved, origin = 'https://app.example', theme = publicationTheme) => route.PUT(new Request(themeUrl(theme), {
    method: 'PUT', headers: { Origin: origin }, body: JSON.stringify({ leadId, saved }),
  }));
  const list = async (theme = publicationTheme) => (await (await route.GET(new Request(themeUrl(theme)))).json()).items;
  assert.equal((await change(true, 'https://other.example')).status, 403);
  assert.deepEqual(await (await change(true)).json(), { saved: true });
  assert.equal((await change(true)).status, 200);
  assert.equal(records.size, 1);
  assert.deepEqual((await list())[0].media, [photo]);
  userId = 'second';
  assert.deepEqual(await list(), []);
  await change(false);
  userId = 'first';
  active = false;
  const saved = await list();
  assert.match(saved[0].rawText, /^В городе открылась выставка/u);
  assert.doesNotMatch(saved[0].rawText, /999|123-45-67/);
  assert.deepEqual(saved[0].media, []);
  moderated = true;
  assert.deepEqual(await list(), []);
  assert.deepEqual(await (await change(false)).json(), { saved: false });
  assert.equal(records.size, 0);
  assert.equal((await change(true)).status, 404);

  active = true;
  moderated = false;
  for (publicationTheme of ['events', 'free']) {
    assert.equal((await change(true)).status, 200);
    const [item] = await list();
    assert.equal(item.publicationTheme, publicationTheme);
    assert.equal(item.title, 'Выставка');
    assert.equal(item.isPublicationSaved, true);
    assert.match(item.rawText, /999 123-45-67/);
    assert.deepEqual(await list('news'), []);
  }
  await change(false, 'https://app.example', 'news');
  assert.equal(records.size, 2);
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
