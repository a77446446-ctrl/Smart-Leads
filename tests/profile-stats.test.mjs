import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './helpers/load-ts.mjs';
import { readBoundedJson } from '../src/lib/bounded-json.ts';

class AuthenticationError extends Error {}

const themeSettings = loadTs('src/lib/application-theme.ts', {});
const publicationPolicy = loadTs('src/lib/publication-policy.ts', {});
const auth = { AuthenticationError, requireCurrentUser: async () => ({ id: 'reader' }) };
const next = { NextResponse: { json: (body, init) => Response.json(body, init) } };
const viewsUrl = 'https://app.example/api/profile/publication-views';
const leadId = 'c0d8c51c-739c-4004-a179-9834a0f75bfc';
const day = 24 * 60 * 60 * 1000;

test('профиль считает личные закладки и уникальные открытия за семь дней в каждой публичной теме', async () => {
  let theme;
  const route = loadTs('src/app/api/profile/stats/route.ts', {
    'next/server': next,
    '@/lib/auth/current-user': auth,
    '@/lib/application-theme': themeSettings,
    '@/lib/publication-policy': publicationPolicy,
    '@/lib/saved-publications': { countVisibleSavedPublications: async (id, publicationTheme) => {
      assert.equal(id, 'reader');
      assert.equal(publicationTheme, theme);
      return 2;
    } },
    '@/lib/prisma': { prisma: {
      setting: { findUnique: async () => ({ value: theme }) },
      publicationOpen: { count: async ({ where }) => {
        assert.equal(where.userId, 'reader');
        assert.equal(where.publicationTheme, theme);
        assert.ok(Math.abs(Date.now() - where.lastOpenedAt.gte.getTime() - 7 * day) < 1000);
        return 3;
      } },
    } },
  });
  for (theme of ['news', 'events', 'free']) {
    const response = await route.GET();
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.deepEqual(await response.json(), { theme, kind: 'public', saved: 2, openedLastSevenDays: 3 });
  }
});

test('в контактных темах учитываются покупки и списания только по теме, включая старые лиды её рубрик', async () => {
  let theme;
  const route = loadTs('src/app/api/profile/stats/route.ts', {
    'next/server': next,
    '@/lib/auth/current-user': auth,
    '@/lib/application-theme': themeSettings,
    '@/lib/publication-policy': publicationPolicy,
    '@/lib/saved-publications': {},
    '@/lib/prisma': { prisma: {
      setting: { findUnique: async () => ({ value: theme }) },
      purchase: { aggregate: async ({ where, _count, _sum }) => {
        assert.deepEqual(where, { userId: 'reader', lead: { is: {
          accessMode: 'CONTACT',
          ...(theme && { OR: [{ publicationTheme: theme }, { publicationTheme: null, category: { is: { theme } } }] }),
        } } });
        assert.deepEqual(_count, { _all: true });
        assert.deepEqual(_sum, { price: true });
        return theme ? { _count: { _all: 2 }, _sum: { price: 250 } } : { _count: { _all: 0 }, _sum: { price: null } };
      } },
    } },
  });
  for (theme of ['jobs', 'orders', 'property', 'goods', 'commerce', 'services', null]) {
    assert.deepEqual(await (await route.GET()).json(), {
      theme, kind: 'contact', purchasedLeads: theme ? 2 : 0, totalSpent: theme ? 250 : 0,
    });
  }
});

test('повторное открытие обновляет ту же запись, закрытые и чужие сохранённые публикации исключаются', async () => {
  const records = new Map();
  let live = true;
  let ownSaved = false;
  let authenticated = true;
  const prisma = {
    lead: { findFirst: async ({ where }) => {
      assert.equal(where.id, leadId);
      assert.equal(where.accessMode, 'PUBLIC');
      assert.equal(where.publicationTheme, 'news');
      assert.equal(where.deletedAt, null);
      assert.ok(where.OR[1].expiresAt.gt instanceof Date);
      return live ? { id: leadId } : null;
    } },
    publicationOpen: { upsert: async ({ where, create, update }) => {
      const key = where.userId_leadId_publicationTheme;
      assert.deepEqual(key, { userId: 'reader', leadId, publicationTheme: 'news' });
      assert.deepEqual(create, { ...key, ...update });
      const id = JSON.stringify(key);
      if (records.has(id)) assert.ok(update.lastOpenedAt >= records.get(id));
      records.set(id, update.lastOpenedAt);
    } },
  };
  const saved = loadTs('src/lib/saved-publications.ts', { '@/lib/prisma': { prisma } });
  const route = loadTs('src/app/api/profile/publication-views/route.ts', {
    'next/server': next,
    '@/lib/auth/current-user': { AuthenticationError, requireCurrentUser: async () => {
      if (!authenticated) throw new AuthenticationError('Войдите');
      return { id: 'reader' };
    } },
    '@/lib/bounded-json': { readBoundedJson },
    '@/lib/prisma': { prisma },
    '@/lib/publication-policy': publicationPolicy,
    '@/lib/saved-publications': { ...saved, countVisibleSavedPublications: async (...args) => {
      assert.deepEqual(args, ['reader', 'news', leadId]);
      return ownSaved ? 1 : 0;
    } },
    '@/lib/same-app-origin': { isSameAppOrigin: request => request.headers.get('origin') === 'https://app.example' },
  });
  const open = (theme = 'news', origin = 'https://app.example') => route.POST(new Request(viewsUrl, {
    method: 'POST', headers: { Origin: origin }, body: JSON.stringify({ leadId, theme }),
  }));
  assert.equal((await open('news', 'https://other.example')).status, 403);
  assert.equal((await open('orders')).status, 400);
  authenticated = false;
  assert.equal((await open()).status, 401);
  authenticated = true;
  assert.equal((await open()).status, 204);
  assert.equal((await open()).status, 204);
  live = false;
  assert.equal((await open()).status, 404);
  ownSaved = true;
  assert.equal((await open()).status, 204);
  assert.equal(records.size, 1);
});
