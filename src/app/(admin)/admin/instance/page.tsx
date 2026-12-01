'use client';

import { useEffect, useState } from 'react';
import { APPLICATION_THEMES } from '@/lib/application-theme';

type Field = { value: string; configured: boolean };
type Snapshot = Record<string, Field>;
type Definition = { key: string; label: string; hint: string; secret?: boolean; inactiveForSelfEmployed?: boolean };
type Feedback = { ok: boolean; message: string };
type TelegramDeliveryState = {
  enabled: boolean;
  connection: Feedback;
  last: { status: string; lastError: string | null; updatedAt: string } | null;
};

function valueToSave(key: string, value: string) {
  return value.trim() || (key === 'LEGAL_OPERATOR_TYPE' ? 'SOLE_PROPRIETOR' : '');
}

function hasFieldChanges(field: Definition, saved: Field | undefined, draft: string) {
  if (!saved) return false;
  const value = valueToSave(field.key, draft);
  if (field.secret) return Boolean(value);
  if (field.key === 'TELEGRAM_PUBLISH_THEMES') {
    return value.split(',').sort().join(',') !== saved.value.split(',').sort().join(',');
  }
  const savedValue = saved.value.trim() || (field.key === 'TELEGRAM_PUBLISH_ENABLED' ? 'false' : '');
  return value !== savedValue;
}

function describeLastDelivery(last: TelegramDeliveryState['last']) {
  if (!last) return 'Отправленных лидов пока нет.';
  if (last.lastError) return `При последней попытке отправки лида возникла ошибка. ${last.lastError}`;
  if (last.status === 'SENT') {
    const time = new Date(last.updatedAt).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
    return `Последний лид отправлен ${time} МСК.`;
  }
  return last.status === 'SENDING' ? 'Лид отправляется…' : 'Отправка лида пока не подтверждена.';
}

const groups: Array<{ title: string; description: string; fields: Definition[] }> = [
  {
    title: 'MAX', description: 'Бот и Mini App вашего экземпляра. После смены токена или секрета обновите подписку webhook.',
    fields: [
      { key: 'MAX_BOT_TOKEN', label: 'Токен бота MAX', hint: 'Из настроек бота на платформе MAX.', secret: true },
      { key: 'MAX_BOT_USERNAME', label: 'Никнейм бота', hint: 'Только часть ссылки max.ru/… — без @ и адреса сайта.' },
      { key: 'MAX_WEBHOOK_SECRET', label: 'Секрет webhook', hint: 'Создайте случайную строку из латинских букв, цифр, _ и -.', secret: true },
    ],
  },
  {
    title: 'Telegram · Вход', description: 'Пара Client ID и Client Secret для входа пользователей на сайт. Оба значения выдаёт BotFather в разделе Login Widget выбранного бота.',
    fields: [
      { key: 'TELEGRAM_CLIENT_ID', label: 'Client ID', hint: 'Числовой ID из раздела Login Widget.' },
      { key: 'TELEGRAM_CLIENT_SECRET', label: 'Client Secret', hint: 'Вставьте секрет из Login Widget. Сервер использует его для подтверждения входа через Telegram.', secret: true },
    ],
  },
  {
    title: 'Telegram · Публикация лидов', description: 'Добавьте бота в группу с правом отправки сообщений или в администраторы канала с правом публикации. После включения бот отправит действующие лиды выбранных тем и продолжит отправлять новые.',
    fields: [
      { key: 'TELEGRAM_BOT_TOKEN', label: 'Токен бота Telegram', hint: 'Токен Bot API из BotFather. Сохраните его перед пробной отправкой.', secret: true },
      { key: 'TELEGRAM_PUBLISH_CHAT_ID', label: 'ID группы или канала', hint: 'Вставьте отрицательное число. Например, для ссылки t.me/c/1234567890/42 ID будет -1001234567890.' },
      { key: 'TELEGRAM_PUBLISH_THEMES', label: 'Темы для публикации', hint: 'Если ничего не выбрано, публикуются все темы.' },
      { key: 'TELEGRAM_PUBLISH_ENABLED', label: 'Автопубликация', hint: 'Сохраните токен и ID чата. Когда пробное сообщение появится в Telegram, выберите «Включена» и нажмите «Сохранить».' },
    ],
  },
  {
    title: 'ЮKassa', description: 'Реквизиты магазина клиента. Реальные платежи требуют заполненных юридических данных ниже.',
    fields: [
      { key: 'YOOKASSA_SHOP_ID', label: 'Shop ID', hint: 'Числовой идентификатор магазина ЮKassa.' },
      { key: 'YOOKASSA_SECRET_KEY', label: 'Секретный ключ API', hint: 'Из кабинета ЮKassa → Интеграция → Ключи API.', secret: true },
      { key: 'YOOKASSA_VAT_CODE', label: 'Код НДС', hint: 'Код из настроек чеков магазина; 1 означает «Без НДС».' },
    ],
  },
  {
    title: 'Оператор сервиса', description: 'Данные владельца экземпляра, который оказывает услугу конечным пользователям и принимает их платежи.',
    fields: [
      { key: 'LEGAL_OPERATOR_TYPE', label: 'Статус оператора', hint: 'Если у вас есть статус ИП, выберите «ИП», в том числе при применении НПД.' },
      { key: 'LEGAL_DOCUMENT_VERSION', label: 'Версия документов', hint: 'Например, 2026-09-16. Измените при обновлении документов.' },
      { key: 'LEGAL_EFFECTIVE_DATE', label: 'Дата начала действия', hint: 'Например, 16 сентября 2026 года.' },
      { key: 'LEGAL_OPERATOR_NAME', label: 'Имя или название', hint: 'Настоящее имя самозанятого, ИП или название организации.' },
      { key: 'LEGAL_TAX_ID', label: 'ИНН', hint: 'Настоящий ИНН оператора.' },
      { key: 'LEGAL_REGISTRATION_ID', label: 'ОГРН / ОГРНИП', hint: 'ОГРН организации или ОГРНИП предпринимателя.', inactiveForSelfEmployed: true },
      { key: 'LEGAL_ADDRESS', label: 'Юридический адрес', hint: 'Адрес организации или ИП для реквизитов сервиса.', inactiveForSelfEmployed: true },
      { key: 'LEGAL_EMAIL', label: 'Email оператора', hint: 'Адрес для юридических обращений пользователей.' },
      { key: 'LEGAL_SUPPORT_EMAIL', label: 'Email поддержки', hint: 'Адрес для вопросов и обращений пользователей.' },
    ],
  },
];

export default function InstancePage() {
  const [snapshot, setSnapshot] = useState<Snapshot>({});
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [telegramTest, setTelegramTest] = useState<Feedback | null>(null);
  const [deliveryStatus, setDeliveryStatus] = useState<TelegramDeliveryState | null>(null);
  const [deliveryError, setDeliveryError] = useState('');
  const isSelfEmployed = draft.LEGAL_OPERATOR_TYPE === 'SELF_EMPLOYED';

  useEffect(() => {
    fetch('/api/admin/instance-config', { cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw new Error('Не удалось загрузить настройки');
        const data = await response.json() as Snapshot;
        setSnapshot(data);
        setDraft(Object.fromEntries(Object.entries(data).map(([key, item]) => [key, item.value])));
      })
      .catch(cause => setError(cause instanceof Error ? cause.message : 'Ошибка загрузки'));
  }, []);

  async function checkTelegramDelivery() {
    setBusy('telegram-check');
    setDeliveryStatus(null);
    setDeliveryError('');
    try {
      const response = await fetch('/api/admin/telegram-publishing', { cache: 'no-store' }).catch(() => null);
      const data = await response?.json().catch(() => null) as (TelegramDeliveryState & { error?: string }) | null | undefined;
      if (!response?.ok || !data?.connection) throw new Error(data?.error || 'Не удалось проверить состояние публикаций.');
      setDeliveryStatus(data);
    } catch (cause) {
      setDeliveryError(cause instanceof Error ? cause.message : 'Не удалось проверить состояние публикаций.');
    } finally {
      setBusy('');
    }
  }

  async function testTelegramDelivery() {
    setBusy('telegram-test');
    setTelegramTest(null);
    try {
      const response = await fetch('/api/admin/telegram-publishing', { method: 'POST' }).catch(() => null);
      const data = await response?.json().catch(() => null);
      if (!response?.ok || data?.ok !== true) throw new Error(data?.error || 'Не удалось отправить пробное сообщение.');
      setTelegramTest({ ok: true, message: 'Telegram подтвердил отправку пробного сообщения. Проверьте ваш канал или группу.' });
    } catch (cause) {
      setTelegramTest({ ok: false, message: cause instanceof Error ? cause.message : 'Не удалось отправить пробное сообщение.' });
    } finally {
      setBusy('');
    }
  }

  async function save(key: string, clear = false) {
    const submittedDraft = draft[key] || '';
    setBusy(key); setError(''); setMessage('');
    try {
      const response = await fetch('/api/admin/instance-config', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ field: key, value: clear ? '' : valueToSave(key, submittedDraft) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Не удалось сохранить');
      setSnapshot(data as Snapshot);
      setDraft(previous => (previous[key] || '') === submittedDraft
        ? { ...previous, [key]: (data as Snapshot)[key]?.value || '' }
        : previous);
      if (key === 'TELEGRAM_BOT_TOKEN' || key === 'TELEGRAM_PUBLISH_CHAT_ID') setTelegramTest(null);
      if (key === 'TELEGRAM_BOT_TOKEN' || key.startsWith('TELEGRAM_PUBLISH_')) {
        setDeliveryStatus(null);
        setDeliveryError('');
      }
      setMessage(clear ? 'Настройка удалена.' : 'Настройка сохранена.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Ошибка сохранения'); }
    finally { setBusy(''); }
  }

  async function connectMaxWebhook() {
    setBusy('webhook'); setError(''); setMessage('');
    try {
      const response = await fetch('/api/admin/bot/chats', { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'MAX не принял webhook');
      setMessage('Webhook MAX подключён: ' + data.webhookUrl);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Ошибка подключения MAX'); }
    finally { setBusy(''); }
  }

  return <main className="mx-auto max-w-4xl pb-16">
    <h1 className="text-3xl font-black">Интеграции и реквизиты</h1>
    <p className="mt-3 text-sm leading-relaxed text-zinc-400">Настройки этого экземпляра. Секреты хранятся зашифрованными и после сохранения больше не отображаются. Пустое поле секрета оставляет прежнее значение.</p>
    {error && <p role="alert" className="mt-5 rounded-lg border border-red-500 bg-red-950 p-4 text-red-100">{error}</p>}
    {message && <p role="status" className="mt-5 rounded-lg border border-green-600 bg-green-950 p-4 text-green-100">{message}</p>}
    {groups.map(group => <section key={group.title} className="mt-8 rounded-xl border border-zinc-700 bg-zinc-900 p-5 sm:p-7">
      <h2 className="text-xl font-black">{group.title}</h2>
      <p className="mt-2 text-sm text-zinc-400">{group.description}</p>
      <div className="mt-5 space-y-6">
        {group.fields.map(field => {
          const inactive = isSelfEmployed && field.inactiveForSelfEmployed;
          const label = isSelfEmployed && field.key === 'LEGAL_OPERATOR_NAME' ? 'ФИО' : field.label;
          const value = draft[field.key] || '';
          const selectedThemes = value.split(',').filter(Boolean);
          const change = (next: string) => setDraft(previous => ({ ...previous, [field.key]: next }));
          const controlClass = 'min-w-0 flex-1 rounded-lg border border-zinc-600 bg-zinc-950 px-3 py-3 text-white';
          const control = field.key === 'LEGAL_OPERATOR_TYPE' ? (
            <select id={field.key} value={value || 'SOLE_PROPRIETOR'} onChange={event => change(event.target.value)} className={controlClass}>
              <option value="SOLE_PROPRIETOR">ИП</option><option value="COMPANY">Организация</option><option value="SELF_EMPLOYED">Самозанятый без ИП</option>
            </select>
          ) : field.key === 'TELEGRAM_PUBLISH_ENABLED' ? (
            <select id={field.key} value={value || 'false'} onChange={event => change(event.target.value)} className={controlClass}>
              <option value="false">Выключена</option><option value="true">Включена</option>
            </select>
          ) : field.key === 'TELEGRAM_PUBLISH_THEMES' ? (
            <div id={field.key} role="group" aria-label={label} className="grid w-full gap-2 sm:grid-cols-2">
              {APPLICATION_THEMES.map(theme => {
                const checked = selectedThemes.includes(theme.id);
                return <label key={theme.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={checked} onChange={() => change((checked ? selectedThemes.filter(id => id !== theme.id) : [...selectedThemes, theme.id]).join(','))} />
                  {theme.name}
                </label>;
              })}
            </div>
          ) : (
            <input id={field.key} type={field.secret ? 'password' : 'text'} autoComplete="off" disabled={inactive} value={inactive ? '' : value} onChange={event => change(event.target.value)} placeholder={inactive ? '' : field.secret && snapshot[field.key]?.configured ? 'Сохранено — введите новое значение только для замены' : 'Введите значение'} className={`${controlClass} disabled:opacity-40`} />
          );
          return <div key={field.key} className="border-t border-zinc-700 pt-5">
            {field.key === 'TELEGRAM_PUBLISH_THEMES' ? <p className="text-sm font-bold">{label}</p> : <label htmlFor={field.key} className="block text-sm font-bold">{label}</label>}
            <p className="mt-1 text-xs text-zinc-400">{inactive ? 'Поле доступно для ИП и организаций.' : field.hint}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {control}
              <button type="button" disabled={inactive || Boolean(busy) || !hasFieldChanges(field, snapshot[field.key], value)} onClick={() => save(field.key)} className="rounded-lg bg-accent px-5 py-3 font-bold text-black disabled:opacity-40">Сохранить</button>
              {field.secret && snapshot[field.key]?.configured && <button type="button" disabled={Boolean(busy)} onClick={() => save(field.key, true)} className="rounded-lg border border-zinc-600 px-3 py-3 text-sm">Удалить</button>}
            </div>
            {field.secret && <p className="mt-2 text-xs text-zinc-400">{snapshot[field.key]?.configured ? 'Секрет настроен' : 'Секрет не настроен'}</p>}
          </div>;
        })}
      </div>
      {group.title === 'MAX' && <button type="button" disabled={Boolean(busy)} onClick={connectMaxWebhook} className="mt-6 rounded-lg border border-zinc-500 px-5 py-3 text-sm font-bold disabled:opacity-40">Подключить webhook MAX</button>}
      {group.title === 'Telegram · Публикация лидов' && <div className="mt-6 space-y-3">
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={Boolean(busy) || !snapshot.TELEGRAM_BOT_TOKEN?.configured || !snapshot.TELEGRAM_PUBLISH_CHAT_ID?.configured} onClick={testTelegramDelivery} className="rounded-lg border border-zinc-500 px-5 py-3 text-sm font-bold disabled:opacity-40">{busy === 'telegram-test' ? 'Отправляем…' : 'Отправить пробное сообщение'}</button>
          <button type="button" disabled={Boolean(busy)} onClick={checkTelegramDelivery} className="rounded-lg border border-zinc-500 px-5 py-3 text-sm font-bold disabled:opacity-40">{busy === 'telegram-check' ? 'Проверяем…' : 'Проверить состояние'}</button>
        </div>
        <div role="status" className="space-y-1 text-sm text-zinc-300">
          {telegramTest && <p className={telegramTest.ok ? 'text-green-300' : 'text-red-300'}>{telegramTest.message}</p>}
          {deliveryError && <p className="text-red-300">{deliveryError}</p>}
          {deliveryStatus && <>
            <p className={deliveryStatus.connection.ok ? 'text-green-300' : 'text-red-300'}>{deliveryStatus.connection.message}</p>
            <p>{deliveryStatus.enabled ? 'Автопубликация включена.' : 'Автопубликация выключена.'} {describeLastDelivery(deliveryStatus.last)}</p>
          </>}
        </div>
      </div>}
    </section>)}
  </main>;
}
