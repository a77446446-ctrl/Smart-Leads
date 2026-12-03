import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './helpers/load-ts.mjs';

const catalog = loadTs('src/lib/application-theme.ts', {});
const routing = loadTs('src/lib/messenger-publication.ts', { '@/lib/application-theme': catalog });
const bounded = loadTs('src/lib/bounded-json.ts', {});
const origin = loadTs('src/lib/same-app-origin.ts', { '@/lib/app-origin': { getAppOrigin: () => 'https://app.example' } });
const request = (body, headers = {}) => new Request('https://app.example/api/admin/application-theme', {
  method: 'POST', headers: { origin: 'https://app.example', 'content-type': 'application/json', ...headers }, body: JSON.stringify(body),
});

function harness() {
  const rows = new Map();
  let denied = false;
  let unavailable = false;
  const prisma = { setting: {
    findUnique: async ({ where }) => { if (unavailable) throw new Error('Ошибка базы'); return rows.has(where.key) ? { key: where.key, value: rows.get(where.key) } : null; },
    findMany: async () => [...rows].map(([key, value]) => ({ key, value })),
    upsert: async ({ where, create, update }) => { if (unavailable) throw new Error('Ошибка базы'); rows.set(where.key, rows.has(where.key) ? update.value : create.value); },
  }, targetChat: { findMany: async () => [] } };
  prisma.$transaction = operation => operation({ ...prisma, $executeRaw: async () => {} });
  const dependencies = {
    'next/server': { NextResponse: { json: (body, init) => Response.json(body, init) } },
    '@/lib/auth/admin-guard': { adminGuard: async () => denied ? Response.json({ error: 'Нет доступа' }, { status: 403 }) : null },
    '@/lib/prisma': { prisma }, '@/lib/application-theme': catalog,
    '@/lib/bounded-json': bounded, '@/lib/same-app-origin': origin,
    '@/lib/instance-config': { isInstanceSettingKey: key => key.startsWith('instance_env_') },
    '@/lib/messenger-publication': routing,
    '@/lib/ai-analysis-settings': loadTs('src/lib/ai-analysis-settings.ts', {}),
    '@/lib/admin-settings-keys': loadTs('src/lib/admin-settings-keys.ts', {
      '@/lib/ai-analysis-settings': loadTs('src/lib/ai-analysis-settings.ts', {}),
    }),
    '@/lib/security/secret-mask': { isSecretSettingKey: () => false, SECRET_MASK: '***' },
  };
  return { rows, route: () => loadTs('src/app/api/admin/application-theme/route.ts', dependencies),
    settings: () => loadTs('src/app/api/admin/settings/route.ts', dependencies),
    deny: () => { denied = true; }, fail: () => { unavailable = true; } };
}

test('тема сохраняется в базе и читается новым экземпляром обработчика; смена оставляет одну тему', async () => {
  const h = harness();
  assert.deepEqual(await (await h.route().GET()).json(), { theme: null });
  for (const theme of catalog.APPLICATION_THEMES) {
    assert.equal((await h.route().POST(request({ theme: theme.id }))).status, 200);
    const response = await h.route().GET();
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { theme: theme.id });
    assert.equal(h.rows.size, 2);
  }
  const revision = h.rows.get(routing.publicationThemeRevisionKey);
  await h.route().POST(request({ theme: 'free' }));
  assert.equal(h.rows.get(routing.publicationThemeRevisionKey), revision);
  await h.route().POST(request({ theme: 'news' }));
  assert.notEqual(h.rows.get(routing.publicationThemeRevisionKey), revision);
});

test('несколько тем, неизвестная тема и лишние поля не заменяют сохранённый выбор', async () => {
  const h = harness();
  await h.route().POST(request({ theme: 'orders' }));
  for (const body of [null, [], 'news', {}, { theme: '' }, { theme: 'unknown' }, { theme: ['news', 'jobs'] }, { theme: 'news', themes: ['jobs'] }]) {
    assert.equal((await h.route().POST(request(body))).status, 400);
  }
  assert.equal(h.rows.get(catalog.APPLICATION_THEME_SETTING_KEY), 'orders');
});

test('проверки прав, источника, формата и размера запроса выполняются до записи', async () => {
  const h = harness();
  assert.equal((await h.route().POST(request({ theme: 'news' }, { origin: 'https://foreign.example' }))).status, 403);
  assert.equal((await h.route().POST(request({ theme: 'news' }, { origin: '' }))).status, 403);
  assert.equal((await h.route().POST(request({ theme: 'news' }, { 'content-type': 'text/plain' }))).status, 415);
  assert.equal((await h.route().POST(request({ theme: 'x'.repeat(1100) }))).status, 413);
  const broken = new Request('https://app.example/api/admin/application-theme', { method: 'POST', headers: { origin: 'https://app.example', 'content-type': 'application/json' }, body: '{' });
  assert.equal((await h.route().POST(broken)).status, 400);
  h.deny();
  assert.equal((await h.route().GET()).status, 403);
  assert.equal((await h.route().POST(request({ theme: 'news' }))).status, 403);
  assert.equal(h.rows.size, 0);
});

test('ошибка базы и повреждённое значение не маскируются темой по умолчанию', async () => {
  const h = harness();
  h.rows.set(catalog.APPLICATION_THEME_SETTING_KEY, 'broken');
  assert.equal((await h.route().GET()).status, 500);
  h.fail();
  assert.equal((await h.route().GET()).status, 503);
  assert.equal((await h.route().POST(request({ theme: 'news' }))).status, 503);
  assert.equal(h.rows.get(catalog.APPLICATION_THEME_SETTING_KEY), 'broken');
});

test('общие настройки не позволяют обойти проверку темы и не перезаписывают её при сохранении', async () => {
  const h = harness();
  await h.route().POST(request({ theme: 'news' }));
  assert.equal((await h.settings().POST(request({ key: catalog.APPLICATION_THEME_SETTING_KEY, value: 'jobs' }))).status, 400);
  assert.deepEqual((await (await h.settings().GET()).json()).map(row => row.key), ['maks_active_target_chats']);
  assert.equal(h.rows.get(catalog.APPLICATION_THEME_SETTING_KEY), 'news');
});

test('категории изолированы по темам: смена темы скрывает старые рубрики и возвращает их при возврате', async () => {
  let activeTheme = 'news';
  const stored = [];
  const categoryPrisma = {
    setting: {
      findUnique: async ({ where }) => where.key === catalog.APPLICATION_THEME_SETTING_KEY ? { key: where.key, value: activeTheme } : null,
    },
    category: {
      findMany: async ({ where }) => stored.filter(item => (!where?.theme || item.theme === where.theme) && (where?.theme !== null || item.theme === null)),
      findFirst: async ({ where }) => stored.find(item =>
        item.theme === where.theme
        && item.name.toLowerCase() === where.name.equals.toLowerCase()
        && (!where.id?.not || item.id !== where.id.not)
      ) ?? null,
      findUnique: async ({ where }) => stored.find(item => item.slug === where.slug || item.id === where.id) ?? null,
      create: async ({ data }) => {
        const created = { id: `cat-${stored.length + 1}`, ...data };
        stored.push(created);
        return created;
      },
      update: async ({ where, data }) => {
        const idx = stored.findIndex(item => item.id === where.id);
        stored[idx] = { ...stored[idx], ...data };
        return stored[idx];
      },
    },
    $transaction: async (fn) => fn(categoryPrisma),
  };
  const api = loadTs('src/app/api/admin/category/route.ts', {
    'next/server': { NextResponse: { json: (body, init) => Response.json(body, init) } },
    '@/lib/auth/admin-guard': { adminGuard: async () => null },
    '@/lib/prisma': { prisma: categoryPrisma },
    '@/lib/application-theme': catalog,
    '@/lib/max-bot': { normalizeMaxNumericId: () => null },
    '@/lib/money': { rublesToKopecks: (value) => Number(value) },
  });

  const postCat = (name) => api.POST(new Request('https://app.example/api/admin/category', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }),
  }));

  assert.equal((await postCat('Другое')).status, 200);
  assert.equal((await postCat('Спорт')).status, 200);
  assert.equal((await postCat('Спорт')).status, 409);
  assert.deepEqual((await (await api.GET()).json()).map(item => item.name), ['Другое', 'Спорт']);

  activeTheme = 'jobs';
  assert.deepEqual(await (await api.GET()).json(), []);
  assert.equal((await postCat('Другое')).status, 200);
  assert.equal((await postCat('Вакансии')).status, 200);
  assert.deepEqual((await (await api.GET()).json()).map(item => item.name), ['Другое', 'Вакансии']);

  activeTheme = 'news';
  assert.deepEqual((await (await api.GET()).json()).map(item => item.name), ['Другое', 'Спорт']);
  assert.notEqual(stored.find(item => item.theme === 'news' && item.name === 'Другое').slug, stored.find(item => item.theme === 'jobs' && item.name === 'Другое').slug);
});

test('нижняя панель подставляет название вкладки по теме и рисует размытое свечение акцентного цвета', async () => {
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const utilsMod = loadTs('src/lib/utils.ts', {});

  for (const theme of catalog.APPLICATION_THEMES) {
    const presentation = catalog.themePresentation(theme.id);
    assert.ok(presentation.myItemsLabel.length > 0);
    assert.ok(presentation.myItemsEmpty.length > 0);
  }
  assert.equal(catalog.themePresentation('news').myItemsLabel, 'Мои новости');
  assert.equal(catalog.themePresentation('orders').myItemsLabel, 'Мои заказы');
  assert.equal(catalog.themePresentation('property').myItemsLabel, 'Мои контакты');
  assert.equal(catalog.themePresentation('commerce').myItemsLabel, 'Мои лиды');

  let activeTheme = 'news';
  const { BottomNav } = loadTs('src/components/ui/BottomNav.tsx', {
    react: React,
    'next/link': { __esModule: true, default: ({ href, children, ...props }) => React.createElement('a', { href, ...props }, children) },
    'next/navigation': { usePathname: () => '/dashboard' },
    'lucide-react': new Proxy({}, { get: () => (props) => React.createElement('svg', props) }),
    '@/lib/utils': utilsMod,
    '@/store/useUser': { useUser: () => ({ user: { applicationTheme: activeTheme } }) },
    '@/lib/application-theme': catalog,
  });

  const newsHtml = renderToStaticMarkup(React.createElement(BottomNav));
  assert.match(newsHtml, /Мои новости/);
  assert.match(newsHtml, /blur-md/);
  assert.match(newsHtml, /var\(--accent-rgb\)/);
  assert.doesNotMatch(newsHtml, /\bbg-accent\b/);

  activeTheme = 'property';
  const propertyHtml = renderToStaticMarkup(React.createElement(BottomNav));
  assert.match(propertyHtml, /Мои контакты/);
});
