import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { encryptInstanceValue, decryptInstanceValue } from '../src/lib/instance-secrets.ts';
import { missingLegalFields } from '../src/lib/legal-required.ts';
import { loadTs } from './helpers/load-ts.mjs';

const master = 'test-only-master-secret-with-at-least-32-chars';

test('вход MAX читает сохранённые значения сразу, в том числе удаление токена', async t => {
  const keys = ['instance_env_MAX_BOT_TOKEN', 'instance_env_MAX_BOT_USERNAME'];
  const saved = new Map();
  for (const [key, value] of Object.entries({ AUTH_SESSION_SECRET: master, MAX_BOT_TOKEN: 'old-token', MAX_BOT_USERNAME: '@old_bot' })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const { readMaxLoginConfig } = loadTs('src/lib/instance-config.ts', {
    'server-only': {},
    '@/lib/prisma': { prisma: { setting: { findMany: async ({ where }) => {
      assert.deepEqual(where.key.in, keys);
      return [...saved].map(([key, value]) => ({ key, value }));
    } } } },
    '@/lib/instance-secrets': { encryptInstanceValue, decryptInstanceValue },
    '@/lib/telegram-publishing-settings': loadTs('src/lib/telegram-publishing-settings.ts', {
      '@/lib/application-theme': loadTs('src/lib/application-theme.ts', {}),
    }),
  });

  assert.deepEqual(await readMaxLoginConfig(), { token: 'old-token', username: 'old_bot' });
  saved.set(keys[0], encryptInstanceValue('new-token', master));
  saved.set(keys[1], encryptInstanceValue('new_bot', master));
  assert.deepEqual(await readMaxLoginConfig(), { token: 'new-token', username: 'new_bot' });
  saved.set(keys[0], encryptInstanceValue('', master));
  assert.deepEqual(await readMaxLoginConfig(), { token: '', username: 'new_bot' });
});

test('секреты клиента шифруются, не раскрываются и требуют прежнего мастер-ключа', () => {
  const value = 'секрет-бота-123';
  const encrypted = encryptInstanceValue(value, master);
  assert.ok(encrypted.startsWith('instance:v1:'));
  assert.ok(!encrypted.includes(value));
  assert.equal(decryptInstanceValue(encrypted, master), value);
  assert.throws(() => decryptInstanceValue(encrypted, 'another-test-master-secret-with-32-chars'));
  assert.throws(() => decryptInstanceValue(encrypted + 'x', master));
  assert.throws(() => encryptInstanceValue(value, 'short'));
  assert.equal(decryptInstanceValue(encryptInstanceValue('', master), master), '');
});

test('администратор получает ссылку на вход для MAX из публичной конфигурации сервера', async () => {
  let allowed = true;
  let origin = 'https://client.example';
  const { GET } = loadTs('src/app/api/admin/instance-config/route.ts', {
    'next/server': { NextResponse: Response },
    '@/lib/auth/admin-guard': { adminGuard: async () => allowed ? null : new Response(null, { status: 403 }) },
    '@/lib/instance-config': { publicInstanceConfig: () => ({ MAX_BOT_TOKEN: { configured: true, value: '' } }) },
    '@/lib/bounded-json': {},
    '@/lib/same-app-origin': {},
    '@/lib/app-origin': { getAppOrigin: () => {
      if (!origin) throw new Error('Публичный адрес не задан');
      return origin;
    } },
  });

  const configured = await GET();
  assert.equal(configured.headers.get('X-Max-Mini-App-Url'), 'https://client.example/login');
  assert.deepEqual(await configured.json(), { MAX_BOT_TOKEN: { configured: true, value: '' } });
  origin = '';
  const missing = await GET();
  assert.equal(missing.status, 200);
  assert.equal(missing.headers.get('X-Max-Mini-App-Url'), null);
  allowed = false;
  assert.equal((await GET()).status, 403);
});

test('самозанятый указывает реальные имя, ИНН и контакты без ОГРНИП и юридического адреса', () => {
  const values = {
    LEGAL_OPERATOR_NAME: 'Иванов Иван', LEGAL_TAX_ID: '123456789012',
    LEGAL_EMAIL: 'owner@example.org', LEGAL_SUPPORT_EMAIL: 'support@example.org',
  };
  assert.deepEqual(missingLegalFields('SELF_EMPLOYED', values), []);
  assert.deepEqual(missingLegalFields('SOLE_PROPRIETOR', values), ['LEGAL_REGISTRATION_ID', 'LEGAL_ADDRESS']);
  assert.deepEqual(missingLegalFields('COMPANY', values), ['LEGAL_REGISTRATION_ID', 'LEGAL_ADDRESS']);
});

test('сохранение доступно только при изменении значения, набора тем или замене секрета', () => {
  const { hasFieldChanges } = loadTs('src/app/(admin)/admin/instance/page.tsx', {
    '@/lib/application-theme': {},
    '@/components/MaxPublicationSettings': {},
  }, 'exports.hasFieldChanges = hasFieldChanges;');
  const saved = value => ({ value, configured: Boolean(value) });
  const shop = { key: 'YOOKASSA_SHOP_ID' };
  assert.equal(hasFieldChanges(shop, undefined, '123'), false);
  assert.equal(hasFieldChanges(shop, saved('123'), ' 123 '), false);
  assert.equal(hasFieldChanges(shop, saved('123'), '456'), true);
  assert.equal(hasFieldChanges(shop, saved('123'), ''), true);

  const themes = { key: 'TELEGRAM_PUBLISH_THEMES' };
  assert.equal(hasFieldChanges(themes, saved('news,jobs'), 'jobs,news'), false);
  assert.equal(hasFieldChanges(themes, saved('news,jobs'), 'news'), true);
  assert.equal(hasFieldChanges(themes, saved('news'), ''), true);
  assert.equal(hasFieldChanges(themes, saved(''), ''), false);

  const enabled = { key: 'TELEGRAM_PUBLISH_ENABLED' };
  assert.equal(hasFieldChanges(enabled, saved(''), 'false'), false);
  assert.equal(hasFieldChanges(enabled, saved('true'), 'false'), true);

  const secret = { key: 'TELEGRAM_CLIENT_SECRET', secret: true };
  assert.equal(hasFieldChanges(secret, { value: '', configured: true }, ' '), false);
  assert.equal(hasFieldChanges(secret, { value: '', configured: true }, 'новый секрет'), true);
});

test('заполнитель никнейма MAX остаётся подсказкой, корректный никнейм сохраняется как значение', () => {
  const { hasFieldChanges, instanceDraftValue } = loadTs('src/app/(admin)/admin/instance/page.tsx', {
    '@/lib/application-theme': {},
    '@/components/MaxPublicationSettings': {},
  }, 'exports.hasFieldChanges = hasFieldChanges; exports.instanceDraftValue = instanceDraftValue;');
  const field = { key: 'MAX_BOT_USERNAME' };
  const invalid = 'Никнейм MAX-бота этого клиента';
  const stored = value => ({ value, configured: Boolean(value) });
  assert.equal(instanceDraftValue(field.key, invalid), '');
  assert.equal(instanceDraftValue(field.key, 'company_bot'), 'company_bot');
  assert.equal(hasFieldChanges(field, stored(invalid), ''), false);
  assert.equal(hasFieldChanges(field, stored(invalid), 'https://max.ru/company_bot'), false);
  assert.equal(hasFieldChanges(field, stored(invalid), 'company_bot'), true);
  assert.equal(hasFieldChanges(field, stored('company_bot'), ' company_bot '), false);
  assert.equal(hasFieldChanges(field, stored('company_bot'), ''), true);
});

test('поля интеграций связаны с видимыми подсказками, пример никнейма выводится только как placeholder', () => {
  const { default: InstancePage, groups } = loadTs('src/app/(admin)/admin/instance/page.tsx', {
    '@/lib/application-theme': loadTs('src/lib/application-theme.ts', {}),
    '@/components/MaxPublicationSettings': loadTs('src/components/MaxPublicationSettings.tsx', {
      '@/lib/admin-category-publication': loadTs('src/lib/admin-category-publication.ts', {}),
    }),
  }, 'exports.groups = groups;');
  const html = renderToStaticMarkup(React.createElement(InstancePage));
  for (const { fields } of groups) {
    for (const { key } of fields) {
      assert.match(html, new RegExp(`id="${key}"[^>]+aria-describedby="${key}-hint"`));
      assert.match(html, new RegExp(`id="${key}-hint"[^>]+>[^<]+`));
    }
  }
  for (const id of ['max-check', 'max-webhook', 'max-discovery', 'max-refresh', 'max-category', 'max-enabled', 'max-channel', 'max-kind', 'telegram-test', 'telegram-check']) {
    assert.ok(html.includes(`aria-describedby="${id}-hint"`));
    assert.ok(html.includes(`id="${id}-hint"`));
  }
  assert.match(html, /id="MAX_BOT_USERNAME"[^>]*placeholder="example_bot"[^>]*value=""/);
  assert.match(html, /id="MAX_WEBHOOK_SECRET-hint"[^>]*>[^<]*32–64 случайных символа/);
  assert.match(html, /обязательная настройка перед первым входом/);
  assert.ok(html.indexOf('Проверить связь с MAX') < html.indexOf('Начать обнаружение'));
});
