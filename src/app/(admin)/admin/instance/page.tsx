'use client';

import { useEffect, useState } from 'react';
import { APPLICATION_THEMES } from '@/lib/application-theme';
import { MaxPublicationSettings } from '@/components/MaxPublicationSettings';

type Field = { value: string; configured: boolean };
type Snapshot = Record<string, Field>;
type Definition = { key: string; label: string; hint: string; placeholder?: string; secret?: boolean; inactiveForSelfEmployed?: boolean };
type Feedback = { ok: boolean; message: string };
type TelegramDeliveryState = {
  enabled: boolean;
  connection: Feedback;
  last: { status: string; lastError: string | null; updatedAt: string } | null;
};

function valueToSave(key: string, value: string) {
  return value.trim() || (key === 'LEGAL_OPERATOR_TYPE' ? 'SOLE_PROPRIETOR' : '');
}

// Формат совпадает с проверкой никнейма при сохранении на сервере.
const maxBotUsernamePattern = /^[A-Za-z0-9_][A-Za-z0-9_-]{1,63}$/;

function instanceDraftValue(key: string, value: string): string {
  if (key === 'MAX_BOT_USERNAME' && !maxBotUsernamePattern.test(value.trim())) return '';
  return value;
}

function hasFieldChanges(field: Definition, saved: Field | undefined, draft: string) {
  if (!saved) return false;
  const value = valueToSave(field.key, draft);
  if (field.secret) return Boolean(value);
  if (field.key === 'MAX_BOT_USERNAME' && value && !maxBotUsernamePattern.test(value)) return false;
  if (field.key === 'TELEGRAM_PUBLISH_THEMES') {
    return value.split(',').sort().join(',') !== saved.value.split(',').sort().join(',');
  }
  const savedValue = instanceDraftValue(field.key, saved.value).trim() || (field.key === 'TELEGRAM_PUBLISH_ENABLED' ? 'false' : '');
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
      { key: 'MAX_BOT_TOKEN', label: 'Токен бота MAX', hint: 'В кабинете MAX для партнёров откройте «Чат-боты», выберите своего бота и скопируйте токен из его настроек.', secret: true },
      { key: 'MAX_BOT_USERNAME', label: 'Никнейм бота', hint: 'Скопируйте имя бота после max.ru/. Например, из ссылки https://max.ru/example_bot сюда нужно вписать example_bot. Знак @, параметры ссылки и пробелы пропустите.', placeholder: 'example_bot' },
      { key: 'MAX_WEBHOOK_SECRET', label: 'Секрет webhook', hint: 'Нужен для получения событий и подключения канала. Сгенерируйте 32–64 случайных символа из латинских букв, цифр, _ и -. После сохранения проверьте связь с MAX в блоке публикации.', placeholder: 'Случайная строка', secret: true },
    ],
  },
  {
    title: 'Telegram · Вход', description: 'Пара Client ID и Client Secret для входа пользователей на сайт. Оба значения выдаёт BotFather в разделе Login Widget выбранного бота.',
    fields: [
      { key: 'TELEGRAM_CLIENT_ID', label: 'Client ID', hint: 'В мини-приложении BotFather выберите бота, откройте Login Widget и скопируйте числовой Client ID.' },
      { key: 'TELEGRAM_CLIENT_SECRET', label: 'Client Secret', hint: 'Скопируйте Client Secret из того же раздела Login Widget. Он используется для входа пользователей через Telegram.', secret: true },
    ],
  },
  {
    title: 'Telegram · Публикация лидов', description: 'Добавьте бота в группу с правом отправки сообщений или в администраторы канала с правом публикации. После включения бот отправит действующие лиды выбранных тем и продолжит отправлять новые.',
    fields: [
      { key: 'TELEGRAM_BOT_TOKEN', label: 'Токен бота Telegram', hint: 'Токен Bot API из BotFather. Сохраните его перед пробной отправкой.', secret: true },
      { key: 'TELEGRAM_PUBLISH_CHAT_ID', label: 'ID группы или канала', hint: 'Вставьте отрицательное число. Например, для ссылки t.me/c/1234567890/42 ID будет -1001234567890.' },
      { key: 'TELEGRAM_PUBLISH_EMOJI_ID', label: 'Фирменная иконка приложения', hint: 'Необязательно. Добавьте изображение аватара в набор пользовательских эмодзи через @Stickers и укажите его числовой custom_emoji_id. Иконка появится на кнопке открытия, если Telegram разрешает боту использовать её в этом чате.', placeholder: 'ID пользовательского эмодзи' },
      { key: 'TELEGRAM_PUBLISH_THEMES', label: 'Темы для публикации', hint: 'Если ничего не выбрано, публикуются все темы.' },
      { key: 'TELEGRAM_PUBLISH_ENABLED', label: 'Автопубликация', hint: 'Сохраните токен и ID чата. Когда пробное сообщение появится в Telegram, выберите «Включена» и нажмите «Сохранить».' },
    ],
  },
  {
    title: 'ЮKassa', description: 'Реквизиты магазина клиента. Реальные платежи требуют заполненных юридических данных ниже.',
    fields: [
      { key: 'YOOKASSA_SHOP_ID', label: 'Shop ID', hint: 'В кабинете ЮKassa откройте «Настройки → Магазин» и скопируйте числовой shopId.' },
      { key: 'YOOKASSA_SECRET_KEY', label: 'Секретный ключ API', hint: 'Возьмите ключ того же магазина в разделе «Интеграция → Ключи API» кабинета ЮKassa.', secret: true },
      { key: 'YOOKASSA_VAT_CODE', label: 'Код НДС', hint: 'Укажите код ставки для чеков этого магазина. Код 1 соответствует варианту «Без НДС».' },
    ],
  },
  {
    title: 'Оператор сервиса', description: 'Данные владельца экземпляра, который оказывает услугу конечным пользователям и принимает их платежи.',
    fields: [
      { key: 'LEGAL_OPERATOR_TYPE', label: 'Статус оператора', hint: 'Если у вас есть статус ИП, выберите «ИП», в том числе при применении НПД.' },
      { key: 'LEGAL_DOCUMENT_VERSION', label: 'Версия документов', hint: 'Например, 2026-09-16. Измените при обновлении документов.' },
      { key: 'LEGAL_EFFECTIVE_DATE', label: 'Дата начала действия', hint: 'Например, 16 сентября 2026 года.' },
      { key: 'LEGAL_OPERATOR_NAME', label: 'Имя или название', hint: 'Введите ФИО самозанятого или ИП либо полное название организации по её реквизитам.' },
      { key: 'LEGAL_TAX_ID', label: 'ИНН', hint: 'Введите ИНН из реквизитов оператора. Поле принимает 10 или 12 цифр.' },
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
  const [clearing, setClearing] = useState(false);
  const [fieldFeedback, setFieldFeedback] = useState<(Feedback & { key: string }) | null>(null);
  const [maxCredentialsRevision, setMaxCredentialsRevision] = useState(0);
  const [maxPublicationBusy, setMaxPublicationBusy] = useState(false);
  const [maxMiniAppUrl, setMaxMiniAppUrl] = useState<string | null>(null);
  const [maxCopyFeedback, setMaxCopyFeedback] = useState('');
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
        setMaxMiniAppUrl(response.headers.get('X-Max-Mini-App-Url') ?? '');
        setSnapshot(data);
        setDraft(Object.fromEntries(Object.entries(data).map(([key, item]) => [key, instanceDraftValue(key, item.value)])));
      })
      .catch(cause => setError(cause instanceof Error ? cause.message : 'Ошибка загрузки'));
  }, []);

  async function copyMaxMiniAppUrl() {
    if (!maxMiniAppUrl) return;
    try {
      await navigator.clipboard.writeText(maxMiniAppUrl);
      setMaxCopyFeedback('Адрес скопирован.');
    } catch {
      setMaxCopyFeedback('Выделите адрес и скопируйте его вручную.');
    }
  }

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
    setBusy(key);
    setClearing(clear);
    setFieldFeedback(null);
    try {
      const response = await fetch('/api/admin/instance-config', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ field: key, value: clear ? '' : valueToSave(key, submittedDraft) }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Не удалось сохранить');
      setSnapshot(data as Snapshot);
      setDraft(previous => (previous[key] || '') === submittedDraft
        ? { ...previous, [key]: instanceDraftValue(key, (data as Snapshot)[key]?.value ?? '') }
        : previous);
      if (key === 'TELEGRAM_BOT_TOKEN' || key === 'TELEGRAM_PUBLISH_CHAT_ID') setTelegramTest(null);
      if (key === 'TELEGRAM_BOT_TOKEN' || key.startsWith('TELEGRAM_PUBLISH_')) {
        setDeliveryStatus(null);
        setDeliveryError('');
      }
      if (key === 'MAX_BOT_TOKEN' || key === 'MAX_WEBHOOK_SECRET') setMaxCredentialsRevision(previous => previous + 1);
      setFieldFeedback({ key, ok: true, message: clear ? 'Настройка удалена.' : 'Настройка сохранена.' });
    } catch (cause) {
      setFieldFeedback({ key, ok: false, message: cause instanceof Error ? cause.message : 'Ошибка сохранения' });
    } finally {
      setBusy('');
      setClearing(false);
    }
  }

  return <main className="mx-auto max-w-4xl pb-16">
    <h1 className="text-3xl font-black">Интеграции и реквизиты</h1>
    <p className="mt-3 text-sm leading-relaxed text-zinc-400">Настройки этого экземпляра. Секреты хранятся зашифрованными и после сохранения больше не отображаются. Пустое поле секрета оставляет прежнее значение.</p>
    {error && <p role="alert" className="mt-5 rounded-lg border border-red-500 bg-red-950 p-4 text-red-100">{error}</p>}
    {groups.map(group => <section key={group.title} className="mt-8 rounded-xl border border-zinc-700 bg-zinc-900 p-5 sm:p-7">
      <h2 className="text-xl font-black">{group.title}</h2>
      <p className="mt-2 text-sm text-zinc-400">{group.description}</p>
      <div className="mt-5 space-y-6">
        {group.fields.map(field => {
          const inactive = isSelfEmployed && field.inactiveForSelfEmployed;
          const label = isSelfEmployed && field.key === 'LEGAL_OPERATOR_NAME' ? 'ФИО' : field.label;
          const value = draft[field.key] || '';
          const hintId = `${field.key}-hint`;
          const invalidNickname = field.key === 'MAX_BOT_USERNAME' && Boolean(value.trim()) && !maxBotUsernamePattern.test(value.trim());
          const storedValue = snapshot[field.key]?.value ?? '';
          const invalidStoredNickname = Boolean(storedValue.trim()) && !instanceDraftValue(field.key, storedValue);
          const fieldMessage = invalidNickname
            ? 'Введите только никнейм бота, как в примере выше.'
            : invalidStoredNickname ? 'В текущей настройке не найден корректный никнейм. Введите никнейм вашего бота и сохраните.' : '';
          const description = fieldMessage ? `${hintId} ${field.key}-message` : hintId;
          const selectedThemes = value.split(',').filter(Boolean);
          const saving = busy === field.key;
          const fieldBusy = Boolean(busy) || (field.key.startsWith('MAX_') && maxPublicationBusy);
          const feedback = fieldFeedback?.key === field.key ? fieldFeedback : null;
          const change = (next: string) => {
            setDraft(previous => ({ ...previous, [field.key]: next }));
            setFieldFeedback(previous => previous?.key === field.key ? null : previous);
          };
          const controlClass = 'min-w-0 flex-1 rounded-lg border border-zinc-600 bg-zinc-950 px-3 py-3 text-white';
          const control = field.key === 'LEGAL_OPERATOR_TYPE' ? (
            <select id={field.key} aria-describedby={description} value={value || 'SOLE_PROPRIETOR'} onChange={event => change(event.target.value)} className={controlClass}>
              <option value="SOLE_PROPRIETOR">ИП</option><option value="COMPANY">Организация</option><option value="SELF_EMPLOYED">Самозанятый без ИП</option>
            </select>
          ) : field.key === 'TELEGRAM_PUBLISH_ENABLED' ? (
            <select id={field.key} aria-describedby={description} value={value || 'false'} onChange={event => change(event.target.value)} className={controlClass}>
              <option value="false">Выключена</option><option value="true">Включена</option>
            </select>
          ) : field.key === 'TELEGRAM_PUBLISH_THEMES' ? (
            <div id={field.key} role="group" aria-label={label} aria-describedby={description} className="grid w-full gap-2 sm:grid-cols-2">
              {APPLICATION_THEMES.map(theme => {
                const checked = selectedThemes.includes(theme.id);
                return <label key={theme.id} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={checked} onChange={() => change((checked ? selectedThemes.filter(id => id !== theme.id) : [...selectedThemes, theme.id]).join(','))} />
                  {theme.name}
                </label>;
              })}
            </div>
          ) : (
            <input id={field.key} aria-describedby={description} aria-invalid={invalidNickname || undefined}
              type={field.secret ? 'password' : 'text'} autoComplete="off" disabled={inactive} value={inactive ? '' : value}
              onChange={event => change(event.target.value)}
              placeholder={inactive ? '' : field.secret && snapshot[field.key]?.configured ? 'Сохранено — введите новое значение только для замены' : field.placeholder ?? 'Введите значение'}
              className={`${controlClass} placeholder:text-zinc-400 disabled:opacity-40`} />
          );
          return <div key={field.key} className="border-t border-zinc-700 pt-5">
            {field.key === 'TELEGRAM_PUBLISH_THEMES' ? <p className="text-sm font-bold">{label}</p> : <label htmlFor={field.key} className="block text-sm font-bold">{label}</label>}
            <p id={hintId} className="mt-1 text-xs text-zinc-400">{inactive ? 'Поле доступно для ИП и организаций.' : field.hint}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {control}
              <button type="button" disabled={inactive || fieldBusy || !hasFieldChanges(field, snapshot[field.key], value)} onClick={() => save(field.key)} className="rounded-lg bg-accent px-5 py-3 font-bold text-black disabled:opacity-40">{saving && !clearing ? 'Сохраняем…' : 'Сохранить'}</button>
              {field.secret && snapshot[field.key]?.configured && <button type="button" disabled={fieldBusy} onClick={() => save(field.key, true)} className="rounded-lg border border-zinc-600 px-3 py-3 text-sm">{saving && clearing ? 'Удаляем…' : 'Удалить'}</button>}
            </div>
            {fieldMessage && <p id={`${field.key}-message`} className="mt-2 text-xs text-zinc-400">{fieldMessage}</p>}
            {(field.secret || saving || feedback) && <p role={feedback && !feedback.ok ? 'alert' : 'status'}
              className={`mt-2 text-xs ${feedback ? feedback.ok ? 'text-green-300' : 'text-red-300' : 'text-zinc-400'}`}>
              {saving ? (clearing ? 'Идёт удаление настройки…' : 'Идёт сохранение, подождите…')
                : feedback?.message ?? (snapshot[field.key]?.configured ? 'Секрет настроен' : 'Секрет не настроен')}
            </p>}
          </div>;
        })}
      </div>
      {group.title === 'MAX' && <>
        <div className="mt-6 space-y-3 border-t border-zinc-700 pt-5">
          <h3 className="font-black">Вход через MAX (обязательная настройка перед первым входом)</h3>
          <ol className="list-decimal space-y-1 pl-4 text-xs leading-relaxed text-zinc-400">
            <li>В кабинете MAX для партнёров откройте «Чат-боты → Настройки» бота, чей токен и никнейм сохранены выше.</li>
            <li>В разделе «Мини-приложение» вставьте адрес ниже в поле «Введите ссылку». Выберите кнопку «Открыть» и нажмите «Сохранить».</li>
            <li>Откройте мини-приложение кнопкой ниже и проверьте вход. Для канала используйте блок «Публикация в MAX».</li>
          </ol>
          <p className="text-xs text-zinc-400">Если бот уже открывает другое приложение, смена адреса изменит его кнопку «Открыть». Чтобы сохранить прежнее приложение, настройте отдельного бота.</p>
          {maxMiniAppUrl && <div>
            <label htmlFor="max-mini-app-url" className="text-xs font-bold">Адрес для поля «Введите ссылку»</label>
            <div className="mt-1 flex flex-wrap gap-2">
              <input id="max-mini-app-url" readOnly value={maxMiniAppUrl} onFocus={event => event.currentTarget.select()}
                className="min-w-0 flex-1 rounded-lg border border-zinc-600 bg-zinc-950 px-3 py-2 text-sm text-white" />
              <button type="button" onClick={copyMaxMiniAppUrl} className="rounded-lg border border-zinc-500 px-3 py-2 text-xs font-bold">Скопировать адрес</button>
            </div>
            {maxCopyFeedback && <p role="status" className="mt-1 text-xs text-zinc-400">{maxCopyFeedback}</p>}
          </div>}
          {maxMiniAppUrl === '' && <p className="text-xs text-zinc-400">Чтобы адрес появился здесь, укажите публичный HTTPS-домен этого экземпляра в NEXT_PUBLIC_APP_URL на сервере.</p>}
          {snapshot.MAX_BOT_TOKEN?.configured && instanceDraftValue('MAX_BOT_USERNAME', snapshot.MAX_BOT_USERNAME?.value ?? '') && (
            <a href="/api/auth/max-link" target="_blank" rel="noopener noreferrer" className="inline-flex rounded-lg border border-zinc-500 px-4 py-3 text-sm font-bold">Открыть мини-приложение в MAX</a>
          )}
        </div>
        <MaxPublicationSettings integrationBusy={busy.startsWith('MAX_')}
          maxConfigured={Boolean(snapshot.MAX_BOT_TOKEN?.configured && snapshot.MAX_WEBHOOK_SECRET?.configured)}
          credentialsRevision={maxCredentialsRevision} onBusyChange={setMaxPublicationBusy} />
      </>}
      {group.title === 'Telegram · Публикация лидов' && <div className="mt-6 space-y-3">
        <div className="flex flex-wrap gap-2">
          <div className="max-w-xs">
            <button type="button" aria-describedby="telegram-test-hint" disabled={Boolean(busy) || !snapshot.TELEGRAM_BOT_TOKEN?.configured || !snapshot.TELEGRAM_PUBLISH_CHAT_ID?.configured} onClick={testTelegramDelivery} className="rounded-lg border border-zinc-500 px-5 py-3 text-sm font-bold disabled:opacity-40">{busy === 'telegram-test' ? 'Отправляем…' : 'Отправить пробное сообщение'}</button>
            <p id="telegram-test-hint" className="mt-2 text-xs text-zinc-400">После сохранения токена и ID чата отправьте пробное сообщение и проверьте, где оно появилось.</p>
          </div>
          <div className="max-w-xs">
            <button type="button" aria-describedby="telegram-check-hint" disabled={Boolean(busy)} onClick={checkTelegramDelivery} className="rounded-lg border border-zinc-500 px-5 py-3 text-sm font-bold disabled:opacity-40">{busy === 'telegram-check' ? 'Проверяем…' : 'Проверить состояние'}</button>
            <p id="telegram-check-hint" className="mt-2 text-xs text-zinc-400">Показывает доступ бота к чату, состояние автопубликации и результат последней отправки лида.</p>
          </div>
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
