import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './helpers/load-ts.mjs';

const overview = loadTs('src/lib/admin-overview.ts', {});
const themes = loadTs('src/lib/application-theme.ts', {});
const publicationPolicy = loadTs('src/lib/publication-policy.ts', {});
const next = { NextResponse: { json: (body, init) => Response.json(body, init) } };
const request = (date = '2026-12-02') => new Request(`https://app.example/api/admin/stats?date=${date}`);

function routeWith(prisma, adminGuard = async () => null) {
  return loadTs('src/app/api/admin/stats/route.ts', {
    'next/server': next,
    '@/lib/auth/admin-guard': { adminGuard },
    '@/lib/application-theme': themes,
    '@/lib/admin-overview': overview,
    '@/lib/publication-policy': publicationPolicy,
    '@/lib/prisma': { prisma },
  });
}

test('календарь обзора использует московские сутки и отклоняет несуществующие даты', () => {
  assert.equal(overview.overviewDayKey(new Date('2026-12-01T21:00:00Z')), '2026-12-02');
  assert.equal(overview.overviewDayKey(new Date('2026-12-01T20:59:59Z')), '2026-12-01');
  assert.deepEqual(overview.overviewDayBounds('2028-02-29'), {
    start: new Date('2028-02-28T21:00:00Z'), end: new Date('2028-02-29T21:00:00Z'),
  });
  for (const date of ['2026-02-29', '2026-11-31', '2026-13-01', '2026-1-01', '']) {
    assert.equal(overview.overviewDayBounds(date), null);
  }
  assert.equal(overview.shiftOverviewDay('2027-01-01', -1), '2026-12-31');
  assert.equal(overview.shiftOverviewDay('2028-02-29', 1), '2028-03-01');
});

test('обзор учитывает обе операции дохода, недавние входы, оплату подписок и публикации текущей темы', async () => {
  const day = { gte: new Date('2026-12-01T21:00:00Z'), lt: new Date('2026-12-02T21:00:00Z') };
  let theme;
  const route = routeWith({
    setting: { findUnique: async () => theme ? { value: theme } : null },
    transaction: { aggregate: async ({ where, _sum }) => {
      assert.deepEqual(where, { type: { in: ['BUY', 'SUBSCRIPTION'] }, createdAt: day });
      assert.deepEqual(_sum, { amount: true });
      return { _sum: { amount: theme ? 1250 : null } };
    } },
    lead: { count: async ({ where }) => {
      const base = { createdAt: day, deletedAt: null, duplicateOfId: null };
      assert.deepEqual(where, !theme ? base : publicationPolicy.themeHasPublications(theme)
        ? { ...base, accessMode: 'PUBLIC', publicationTheme: theme }
        : { ...base, accessMode: 'CONTACT', OR: [
          { publicationTheme: theme }, { publicationTheme: null, category: { is: { theme } } },
        ] });
      return theme ? 10 : 0;
    } },
    user: { count: async ({ where }) => {
      assert.equal(where.role, 'USER');
      assert.equal(where.deletedAt, null);
      assert.equal(where.lastLoginAt.lte - where.lastLoginAt.gte, 7 * 86_400_000);
      assert.ok(Math.abs(Date.now() - where.lastLoginAt.lte.getTime()) < 2_000);
      return theme ? 3 : 0;
    } },
    $queryRaw: async (segments, now) => {
      const sql = segments.join('?');
      assert.match(sql, /COUNT\(DISTINCT \(subscription\."userId", subscription\."categoryId"\)\)/);
      assert.match(sql, /"expiresAt" > \?/);
      assert.match(sql, /subscriber\."deletedAt" IS NULL/);
      assert.match(sql, /payment\."userId" = subscription\."userId"/);
      assert.match(sql, /payment\."categoryId" = subscription\."categoryId"/);
      assert.match(sql, /payment\.status = 'SUCCEEDED'/);
      assert.match(sql, /payment\."creditedAt" IS NOT NULL/);
      assert.match(sql, /payment\.amount > 0/);
      assert.ok(Math.abs(Date.now() - now.getTime()) < 2_000);
      return [{ count: theme ? 2 : 0 }];
    },
  });
  for (theme of [...themes.APPLICATION_THEMES.map(item => item.id), null]) {
    const response = await route.GET(request());
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
    assert.deepEqual(await response.json(), {
      theme, revenueForDay: theme ? 1250 : 0, newPublications: theme ? 10 : 0,
      activeUsers: theme ? 3 : 0, paidSubscriptions: theme ? 2 : 0,
    });
    if (theme) assert.ok(overview.overviewPublicationLabels[theme]);
  }
});

test('обзор запрещает доступ до чтения БД и возвращает 400 для некорректной даты', async () => {
  const denied = routeWith({}, async () => Response.json({ error: 'Доступ запрещён' }, { status: 403 }));
  assert.equal((await denied.GET(request())).status, 403);
  assert.equal((await routeWith({}).GET(request('2026-02-30'))).status, 400);
});
