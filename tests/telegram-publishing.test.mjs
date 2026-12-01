import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './helpers/load-ts.mjs';
import * as themes from '../src/lib/application-theme.ts';
import * as leadContent from '../src/lib/lead-content.ts';
import * as leadLocation from '../src/lib/lead-location.ts';
import * as contacts from '../src/lib/redact-contact.ts';

const settings = loadTs('src/lib/telegram-publishing-settings.ts', { '@/lib/application-theme': themes });
const { sendTelegramPublication, telegramPublicationMessage } = loadTs('src/lib/telegram-bot-publishing.ts', {
  'server-only': {},
  '@/lib/lead-content': leadContent,
  '@/lib/lead-location': leadLocation,
  '@/lib/redact-contact': contacts,
  '@/lib/telegram-publishing-settings': settings,
});

const token = '123456789:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const chatId = '-1001234567890';
const origin = 'https://leads.example.test';

test('публикация Telegram принимает группу, канал и выбранные темы', () => {
  assert.ok(settings.isTelegramBotToken(token));
  assert.ok(!settings.isTelegramBotToken(token + '/sendMessage'));
  assert.ok(settings.isTelegramGroupId(chatId));
  assert.ok(settings.isTelegramGroupId('-12345'));
  assert.ok(!settings.isTelegramGroupId('12345'));
  assert.ok(!settings.isTelegramGroupId('-9007199254740992'));
  assert.deepEqual(settings.parseTelegramThemes('news,jobs,news'), ['news', 'jobs']);
  assert.deepEqual(settings.parseTelegramThemes(''), []);
  assert.throws(() => settings.parseTelegramThemes('unknown'));
});

test('Telegram скрывает закрытый контакт, ограничивает длину и ведёт на карточку', () => {
  const lead = {
    id: 'public-id', title: 'Вакансия водителя', rawText: 'Позвонить +79991234567 или @contact_me\n' + '🚚Вакансия. '.repeat(700),
    city: 'Москва', accessMode: 'CONTACT', publicationTheme: 'jobs', category: { name: 'Водители', theme: 'jobs' },
  };
  const message = telegramPublicationMessage(lead, origin);
  assert.doesNotMatch(message.text, /79991234567|@contact_me/);
  assert.match(message.text, /Полный текст доступен в Smart Leads/);
  assert.ok(message.text.length <= 4096);
  assert.equal(message.button.url, `${origin}/dashboard?lead=public-id`);

  const news = telegramPublicationMessage({ ...lead, title: 'Открылась выставка', rawText: 'Открылась выставка\nПублика принимает участие.', accessMode: 'PUBLIC', publicationTheme: 'news' }, origin);
  assert.equal(news.button.text, 'Открыть новость');
  assert.equal(news.text.match(/Открылась выставка/g)?.length, 1);
  assert.match(news.text, /Публика принимает участие/);
});

test('Telegram отправляет сообщение в указанный чат и различает лимит и неоднозначную ошибку', async context => {
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true, result: { message_id: 1 } }));
  await sendTelegramPublication(token, chatId, 'Текст лида');
  const [url, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(new URL(url).origin, 'https://api.telegram.org');
  assert.equal(options.redirect, 'error');
  assert.equal(JSON.parse(options.body).chat_id, chatId);
  assert.ok(!options.body.includes(token));

  fetchMock.mock.mockImplementation(async () => Response.json({ ok: false, parameters: { retry_after: 25 } }, { status: 429 }));
  await assert.rejects(sendTelegramPublication(token, chatId, 'Текст лида'), error => error.retryAfterSeconds === 25);

  fetchMock.mock.mockImplementation(async () => { throw new Error(url); });
  await assert.rejects(sendTelegramPublication(token, chatId, 'Текст лида'), error => {
    assert.ok(!error.message.includes(token));
    return error.retryAfterSeconds === null;
  });
});
