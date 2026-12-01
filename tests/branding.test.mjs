import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { DEFAULT_BRANDING, parseBranding, brandingFromStorage } from '../src/lib/branding.ts';
import { readBoundedJson } from '../src/lib/bounded-json.ts';
import { BRANDING_SETTING_KEY } from '../src/lib/branding.ts';
import { loadTs } from './helpers/load-ts.mjs';

async function routeHarness(denied = null) {
  const source = await readFile(new URL('../src/app/api/admin/branding/route.ts', import.meta.url), 'utf8');
  const executable = stripTypeScriptTypes(source).replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
  let stored = null;
  let writes = 0;
  const handlers = new Function('NextResponse', 'adminGuard', 'prisma', 'getBrandingKey', 'parseBranding', 'readBrandingForKey', 'readBoundedJson', 'isSameAppOrigin', executable + '\nreturn { GET, POST };')(
    { json: (body, init) => Response.json(body, init) },
    async () => denied,
    { setting: { upsert: async args => { assert.equal(args.where.key, BRANDING_SETTING_KEY); stored = args.update.value; writes++; } } },
    async () => BRANDING_SETTING_KEY, parseBranding, async () => brandingFromStorage(stored), readBoundedJson,
    request => request.headers.get('origin') === 'https://example.org',
  );
  return { ...handlers, writes: () => writes };
}

function request(body, origin = 'https://example.org') {
  return new Request('https://example.org/api/admin/branding', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body),
  });
}

test('публичный Origin проходит за внутренним URL прокси, чужой и пустой блокируются', () => {
  const appOrigin = loadTs('src/lib/app-origin.ts', {});
  const { isSameAppOrigin } = loadTs('src/lib/same-app-origin.ts', { '@/lib/app-origin': appOrigin });
  const previousUrl = process.env.NEXT_PUBLIC_APP_URL;
  const previousMode = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = 'production';
    process.env.NEXT_PUBLIC_APP_URL = 'https://client.example.org';
    const internal = 'http://localhost:3000/api/admin/branding';
    assert.equal(isSameAppOrigin(new Request(internal, { headers: { Origin: 'https://client.example.org' } })), true);
    assert.equal(isSameAppOrigin(new Request(internal, { headers: { Origin: 'https://evil.example.org' } })), false);
    assert.equal(isSameAppOrigin(new Request(internal)), false);
  } finally {
    if (previousUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = previousUrl;
    if (previousMode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousMode;
  }
});

test('настоящие обработчики бренда сохраняют настройки и возвращают их без кэширования', async () => {
  const api = await routeHarness();
  const response = await api.POST(request({ name: 'Новости дня', heroImageUrl: '/api/uploads/img_main' }));
  assert.equal(response.status, 200);
  assert.equal(api.writes(), 1);
  const read = await api.GET();
  assert.equal(read.headers.get('cache-control'), 'no-store');
  const saved = await read.json();
  assert.equal(saved.name, 'Новости дня');
  assert.equal(saved.heroImageUrl, '/api/uploads/img_main');
});

test('отказ авторизации, чужой Origin и опасные настройки не вызывают запись', async () => {
  for (const status of [401, 403]) {
    const api = await routeHarness(Response.json({ error: 'Нет доступа' }, { status }));
    assert.equal((await api.GET()).status, status);
    assert.equal((await api.POST(request({ name: 'Подмена' }))).status, status);
    assert.equal(api.writes(), 0);
  }
  const api = await routeHarness();
  assert.equal((await api.POST(request({ name: 'Подмена' }, 'https://evil.example'))).status, 403);
  assert.equal((await api.POST(request({ logoUrl: '//evil.example' }))).status, 400);
  assert.equal((await api.POST(request({ name: 'я'.repeat(9000) }))).status, 413);
  assert.equal((await api.POST(new Request('https://example.org', { method: 'POST', headers: { Origin: 'https://example.org' }, body: '{}' }))).status, 415);
  assert.equal(api.writes(), 0);
});

test('пустой экземпляр получает нейтральный бренд; настройки сохраняют произвольное название клиента', () => {
  assert.deepEqual(brandingFromStorage(null), DEFAULT_BRANDING);
  const brand = parseBranding({ name: ' СтройЛид ', accent: '#aaffdd', logoUrl: '/api/uploads/img_example', heroImageUrl: '/api/uploads/img_hero', supportEmail: 'support@example.org' });
  assert.equal(brand.name, 'СтройЛид');
  assert.equal(brand.accent, '#AAFFDD');
  assert.equal(brand.heroImageUrl, '/api/uploads/img_hero');
  assert.deepEqual(brandingFromStorage(JSON.stringify(brand)), brand);
  assert.equal(brandingFromStorage(JSON.stringify({ name: 'Старый бренд' })).heroImageUrl, '');
});

test('повреждённая настройка восстанавливается безопасно; секреты и неизвестные поля не принимаются', () => {
  for (const value of ['null', '[]', '{', '{"accent":"invalid"}']) assert.deepEqual(brandingFromStorage(value), DEFAULT_BRANDING);
  for (const input of [null, [], { name: '' }, { name: 'x'.repeat(61) }, { MAX_BOT_TOKEN: 'secret' }, { accent: '#000000' }, { accent: 'red;display:none' }, { name: 'Имя\u0000' }, { supportEmail: 'x\r\n@example.org' }]) {
    assert.throws(() => parseBranding(input));
  }
});

test('изображения бренда не допускают внешние ресурсы, исполняемые URL и обход путей', () => {
  for (const imageUrl of ['javascript:alert(1)', '//evil.example/logo', 'https://evil.example/x', '/api/uploads/../../.env', '/api/uploads/img_a?x=1', 'data:image/svg+xml,evil']) {
    assert.throws(() => parseBranding({ logoUrl: imageUrl }));
    assert.throws(() => parseBranding({ heroImageUrl: imageUrl }));
  }
});

test('JSON ограничен реальными байтами, включая поток без Content-Length', async () => {
  const request = new Request('https://example.org', { method: 'POST', body: JSON.stringify({ name: 'Новости' }) });
  assert.deepEqual(await readBoundedJson(request), { name: 'Новости' });
  const stream = new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(4096)); controller.enqueue(new Uint8Array(4097)); controller.close(); },
  });
  await assert.rejects(readBoundedJson(new Request('https://example.org', { method: 'POST', body: stream, duplex: 'half' })), RangeError);
  await assert.rejects(readBoundedJson(new Request('https://example.org', { method: 'POST', body: '{' })));
});

test('шапка ленты и подвал показывают Smart Leads при нейтральном бренде и кастомный бренд после настройки', async () => {
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const brandingMod = await import('../src/lib/branding.ts');
  const utilsMod = loadTs('src/lib/utils.ts', {});
  let activeBrand = { ...DEFAULT_BRANDING };
  const providerStub = {
    useBranding: () => activeBrand,
    useDisplayBrandName: () => activeBrand.name,
  };
  const { Logo } = loadTs('src/components/Logo.tsx', {
    react: React,
    '@/lib/branding': brandingMod,
    '@/lib/utils': utilsMod,
    '@/components/BrandingProvider': providerStub,
  });
  const { LegalFooter } = loadTs('src/components/legal/LegalFooter.tsx', {
    react: React,
    'next/link': { __esModule: true, default: ({ href, children, ...props }) => React.createElement('a', { href, ...props }, children) },
    '@/components/BrandingProvider': providerStub,
  });


  const neutralHtml = renderToStaticMarkup(React.createElement(Logo));
  assert.match(neutralHtml, /\/brand-mark\.svg/);
  assert.match(neutralHtml, /\/brand-wordmark-light\.svg/);
  assert.match(neutralHtml, /alt="Smart Leads"/);
  assert.match(neutralHtml, />Работа<.*>Заказы<.*>Новости</);
  assert.equal((neutralHtml.match(/aria-hidden="true"[^>]*rounded-full bg-\[#8AB800\]/g) || []).length, 2);
  const neutralFooter = renderToStaticMarkup(React.createElement(LegalFooter));
  assert.match(neutralFooter, />© \d{4} Smart Leads</);

  activeBrand = { ...DEFAULT_BRANDING, name: 'Чат работы', logoUrl: '/api/uploads/img_logo' };
  const customHtml = renderToStaticMarkup(React.createElement(Logo));
  assert.match(customHtml, /\/api\/uploads\/img_logo/);
  assert.doesNotMatch(customHtml, /text-black\/35/);
  assert.match(customHtml, />Чат работы</);
  assert.doesNotMatch(customHtml, /brand-wordmark|>Заказы</);
  const adminHtml = renderToStaticMarkup(React.createElement(Logo, { variant: 'admin' }));
  assert.match(adminHtml, /\/brand-wordmark-dark\.svg/);
  assert.match(adminHtml, /alt="Smart Leads"/);
  assert.doesNotMatch(adminHtml, /img_logo|Чат работы/);
  activeBrand = { ...activeBrand, logoUrl: '' };
  const nameOnlyHtml = renderToStaticMarkup(React.createElement(Logo));
  assert.match(nameOnlyHtml, /\/brand-mark\.svg/);
  assert.match(nameOnlyHtml, />Чат работы</);
  activeBrand = { ...DEFAULT_BRANDING, logoUrl: '/api/uploads/img_logo' };
  const logoOnlyHtml = renderToStaticMarkup(React.createElement(Logo));
  assert.match(logoOnlyHtml, /\/api\/uploads\/img_logo/);
  assert.match(logoOnlyHtml, /\/brand-wordmark-light\.svg/);
  activeBrand = { ...DEFAULT_BRANDING, name: 'Чат работы' };
  const customFooter = renderToStaticMarkup(React.createElement(LegalFooter));
  assert.match(customFooter, />© \d{4} Чат работы</);
});

test('оформление следует за выбранной темой при переходе туда и обратно', async () => {
  const rows = new Map([
    ['application_theme', 'news'],
    [BRANDING_SETTING_KEY + '_news', JSON.stringify({ name: 'Новости', logoUrl: '/api/uploads/img_news' })],
  ]);
  const store = loadTs('src/lib/branding-server.ts', {
    'server-only': {},
    react: { cache: fn => fn },
    '@/lib/prisma': { prisma: { setting: { findUnique: async ({ where }) => ({ value: rows.get(where.key) }) } } },
    '@/lib/branding': await import('../src/lib/branding.ts'),
    '@/lib/application-theme': await import('../src/lib/application-theme.ts'),
  });
  const current = async () => store.readBrandingForKey(await store.getBrandingKey());
  const news = await current();
  assert.equal(news.name, 'Новости');
  rows.set('application_theme', 'jobs');
  assert.deepEqual(await current(), DEFAULT_BRANDING);
  rows.set(await store.getBrandingKey(), JSON.stringify({ name: 'Вакансии' }));
  assert.equal((await current()).name, 'Вакансии');
  rows.set('application_theme', 'news');
  assert.deepEqual(await current(), news);
});
