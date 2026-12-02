'use client';

import { useEffect, useRef, useState } from 'react';
import {
  maxPublicationOf, readAdminCategories, sameMaxPublication, updateAdminCategory,
  type AdminCategoryWithPublication, type MaxPublication,
} from '@/lib/admin-category-publication';

type Channel = { chatId: string; title: string | null; kind: string; active: boolean };
type Action = 'webhook' | 'discover' | 'refresh' | 'save';
type Feedback = { ok: boolean; message: string };
const channelUrl = '/api/admin/bot/chats';
const selectClass = 'mt-2 w-full rounded-lg border border-zinc-600 bg-zinc-950 px-3 py-3 text-white disabled:opacity-40';
const buttonClass = 'rounded-lg border border-zinc-500 px-4 py-3 text-sm font-bold disabled:opacity-40';
const hintClass = 'mt-1 text-xs text-zinc-400';

async function readChannels(signal: AbortSignal): Promise<Channel[]> {
  const response = await fetch(channelUrl, { cache: 'no-store', signal });
  const data = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(data)) throw new Error(data?.error || 'Не удалось загрузить MAX-каналы');
  return data.filter(channel => channel.active);
}

export function MaxPublicationSettings({ integrationBusy }: { integrationBusy: boolean }) {
  const [categories, setCategories] = useState<AdminCategoryWithPublication[]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoryError, setCategoryError] = useState('');
  const [channels, setChannels] = useState<Channel[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [drafts, setDrafts] = useState<Record<string, MaxPublication>>({});
  const [busy, setBusy] = useState<Action | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const activeRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    activeRequest.current = controller;
    const { signal } = controller;
    const requestedCategory = new URLSearchParams(window.location.search).get('category');
    void readAdminCategories(signal).then(items => {
      if (signal.aborted) return;
      setCategories(items);
      if (items.some(item => item.id === requestedCategory)) setSelectedId(requestedCategory ?? '');
    }).catch(error => {
      if (!signal.aborted) setCategoryError(error.message);
    }).finally(() => {
      if (!signal.aborted) setCategoriesLoading(false);
    });
    void readChannels(signal).then(items => {
      if (!signal.aborted) setChannels(items);
    }).catch(error => {
      if (!signal.aborted) setFeedback({ ok: false, message: error.message });
    });
    return () => controller.abort();
  }, []);

  const category = categories.find(item => item.id === selectedId);
  const saved = category ? maxPublicationOf(category) : null;
  const draft = drafts[selectedId] ?? saved;
  const changed = Boolean(draft && saved && !sameMaxPublication(draft, saved));
  const disabled = integrationBusy || busy !== null;

  function changeDraft(patch: Partial<MaxPublication>) {
    if (!saved) return;
    setDrafts(previous => ({ ...previous, [selectedId]: { ...(previous[selectedId] ?? saved), ...patch } }));
  }

  async function run(action: Action, work: (signal: AbortSignal) => Promise<void>) {
    const signal = activeRequest.current?.signal;
    if (!signal || signal.aborted || disabled) return;
    setBusy(action);
    setFeedback(null);
    try {
      await work(signal);
    } catch (error) {
      if (!signal.aborted) setFeedback({ ok: false, message: error instanceof Error ? error.message : 'Операцию выполнить не удалось' });
    } finally {
      if (!signal.aborted) setBusy(null);
    }
  }

  function connectWebhook(discover: boolean) {
    void run(discover ? 'discover' : 'webhook', async signal => {
      const knownChatIds = new Set(discover ? (await readChannels(signal)).map(channel => channel.chatId) : []);
      const response = await fetch(channelUrl, { method: 'POST', signal });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.ok !== true) throw new Error(data?.error || 'Не удалось подключить webhook MAX');
      if (signal.aborted) return;
      if (!discover) {
        setFeedback({ ok: true, message: 'Webhook MAX подключён.' });
        return;
      }

      setFeedback({ ok: true, message: 'Опубликуйте любой новый пост в канале MAX. Ожидание до 60 секунд.' });
      for (let attempt = 0; attempt < 30; attempt += 1) {
        await new Promise(resolve => window.setTimeout(resolve, 2_000));
        if (signal.aborted) return;
        const items = await readChannels(signal);
        if (signal.aborted) return;
        setChannels(items);
        const detectedChat = items.find(channel => !knownChatIds.has(channel.chatId));
        if (detectedChat) {
          changeDraft({ showcaseEnabled: true, showcaseChatId: detectedChat.chatId });
          setFeedback({ ok: true, message: category
            ? 'Канал обнаружен и выбран. Сохраните настройки публикации.'
            : 'Канал обнаружен. Выберите категорию и канал из списка.' });
          return;
        }
      }
      setFeedback({ ok: true, message: 'Новый канал пока не обнаружен. Проверьте права бота и повторите обнаружение.' });
    });
  }

  function save() {
    if (!category || !draft || !saved || !changed || (draft.showcaseEnabled && !draft.showcaseChatId)) return;
    void run('save', async signal => {
      let conflict = false;
      const updated = await updateAdminCategory(category.id, current => {
        const currentPublication = maxPublicationOf(current);
        if (sameMaxPublication(currentPublication, draft)) return null;
        if (!sameMaxPublication(currentPublication, saved)) {
          conflict = true;
          return null;
        }
        return draft;
      });
      if (signal.aborted) return;
      setCategories(previous => previous.map(item => item.id === updated.id ? updated : item));
      setDrafts(previous => {
        const next = { ...previous };
        delete next[updated.id];
        return next;
      });
      setFeedback(conflict
        ? { ok: false, message: 'Настройки этой категории уже изменились. Загружены актуальные значения.' }
        : { ok: true, message: 'Настройки публикации сохранены.' });
    });
  }

  return <div id="max-publication" className="mt-6 scroll-mt-24 space-y-4 border-t border-zinc-700 pt-5">
    <div>
      <h3 className="text-base font-black">Публикация в MAX</h3>
      <p className="mt-1 text-xs text-zinc-400">Канал и тип витрины задаются для каждой категории текущей темы.</p>
    </div>
    <div className="grid gap-4 sm:grid-cols-3">
      <div>
        <button type="button" aria-describedby="max-webhook-hint" className={buttonClass} disabled={disabled} onClick={() => connectWebhook(false)}>
          {busy === 'webhook' ? 'Подключаем…' : 'Подключить webhook MAX'}
        </button>
        <p id="max-webhook-hint" className={hintClass}>Нажмите после сохранения токена и секрета. Webhook позволяет приложению получать события от MAX.</p>
      </div>
      <div>
        <button type="button" aria-describedby="max-discovery-hint" className={buttonClass} disabled={disabled} onClick={() => connectWebhook(true)}>
          {busy === 'discover' ? 'Ожидаем событие MAX…' : 'Начать обнаружение'}
        </button>
        <p id="max-discovery-hint" className={hintClass}>Назначьте бота администратором канала с правом читать и публиковать сообщения. Нажмите кнопку и опубликуйте новый пост в канале.</p>
      </div>
      <div>
        <button type="button" aria-describedby="max-refresh-hint" className={buttonClass} disabled={disabled} onClick={() => void run('refresh', async signal => {
          const items = await readChannels(signal);
          if (signal.aborted) return;
          setChannels(items);
          setFeedback({ ok: true, message: items.length ? 'Список MAX-каналов обновлён.' : 'Подключённых MAX-каналов пока нет.' });
        })}>
          {busy === 'refresh' ? 'Обновляем…' : 'Обновить список каналов'}
        </button>
        <p id="max-refresh-hint" className={hintClass}>Загружает список каналов, которые бот уже обнаружил.</p>
      </div>
    </div>
    {feedback && <p role={feedback.ok ? 'status' : 'alert'} className={`text-sm ${feedback.ok ? 'text-green-300' : 'text-red-300'}`}>{feedback.message}</p>}
    {categoryError && <p role="alert" className="text-sm text-red-300">{categoryError}</p>}
    <div className="max-w-md">
      <label htmlFor="max-publication-category" className="text-sm font-bold">Категория</label>
      <p id="max-category-hint" className={hintClass}>Выберите рубрику, для которой хотите настроить отправку в MAX.</p>
      <select id="max-publication-category" aria-describedby="max-category-hint" className={selectClass} value={selectedId} disabled={disabled || categoriesLoading || !categories.length}
        onChange={event => { setSelectedId(event.target.value); setFeedback(null); }}>
        <option value="">{categoriesLoading ? 'Загрузка категорий…' : categories.length ? 'Выберите категорию' : 'Нет доступных категорий'}</option>
        {categories.map(item => <option key={item.id} value={item.id}>{item.name}{item.showcaseEnabled ? ' · публикация включена' : ''}</option>)}
      </select>
    </div>
    <fieldset disabled={disabled || !draft} hidden={!draft} className="space-y-4">
      <label className="flex items-center gap-2 text-sm font-bold">
        <input type="checkbox" aria-describedby="max-enabled-hint" checked={draft?.showcaseEnabled ?? false}
          onChange={event => changeDraft({ showcaseEnabled: event.target.checked })} />
        Публиковать в MAX
      </label>
      <p id="max-enabled-hint" className="text-xs text-zinc-400">Включает отправку анонсов контактных лидов этой категории в выбранный канал.</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="max-publication-channel" className="text-sm font-bold">Канал для публикации лидов</label>
          <p id="max-channel-hint" className={hintClass}>Выберите канал, куда бот будет отправлять анонсы.</p>
          <select id="max-publication-channel" aria-describedby="max-channel-hint" className={selectClass} value={draft?.showcaseChatId ?? ''} disabled={!draft?.showcaseEnabled}
            onChange={event => changeDraft({ showcaseChatId: event.target.value || null })}>
            <option value="">Выберите подключённый MAX-канал</option>
            {channels.map(channel => <option key={channel.chatId} value={channel.chatId}>{channel.title || `Чат ${channel.chatId}`}</option>)}
            {draft?.showcaseChatId && !channels.some(channel => channel.chatId === draft.showcaseChatId) &&
              <option value={draft.showcaseChatId}>Текущий ID канала: {draft.showcaseChatId}</option>}
          </select>
        </div>
        <div>
          <label htmlFor="max-publication-kind" className="text-sm font-bold">Тип витрины</label>
          <p id="max-kind-hint" className={hintClass}>Укажите тип канала как в MAX. Права участников задаются в самом MAX.</p>
          <select id="max-publication-kind" aria-describedby="max-kind-hint" className={selectClass} value={draft?.showcaseKind ?? 'PUBLIC'} disabled={!draft?.showcaseEnabled}
            onChange={event => changeDraft({ showcaseKind: event.target.value === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC' })}>
            <option value="PUBLIC">Публичная</option>
            <option value="PRIVATE">Приватная</option>
          </select>
        </div>
      </div>
      <button type="button" onClick={save} disabled={!changed || (draft?.showcaseEnabled && !draft.showcaseChatId)}
        className="rounded-lg bg-accent px-5 py-3 text-sm font-bold text-black disabled:opacity-40">
        {busy === 'save' ? 'Сохраняем…' : 'Сохранить публикацию'}
      </button>
    </fieldset>
  </div>;
}
