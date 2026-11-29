'use client';

import { useEffect, useRef, useState } from 'react';
import type { PositionApiBalance } from '@/lib/position-api';

const endpoint = '/api/admin/settings/position-api';
const inputClass = 'min-w-0 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white placeholder:text-zinc-500';
const buttonClass = 'min-h-9 rounded-lg border border-zinc-700 px-3 py-2 text-xs font-bold text-white hover:bg-zinc-800 disabled:opacity-50';

interface SettingsResponse {
  configured: boolean;
  model: string | null;
  models: string[];
  error?: string;
  balance?: PositionApiBalance | null;
  balanceError?: string;
}

type Action = 'connect' | 'connect-with-model' | 'save-model' | 'test-model' | 'refresh-balance';
type BalanceResponse = Pick<SettingsResponse, 'balance' | 'balanceError'>;
const formatTokens = new Intl.NumberFormat('ru-RU');

function mergeBalance(current: SettingsResponse | null, { balance, balanceError }: BalanceResponse) {
  return current ? { ...current, balance: balanceError ? current.balance : balance, balanceError } : current;
}

async function readResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    throw new Error(data?.error || 'Не удалось выполнить запрос.');
  }
  return data as T;
}

export function PositionApiSettings({ parserRunning, lastParserRun }: { parserRunning: boolean; lastParserRun: number }) {
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState<Action | null>(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const balanceRefreshPending = useRef(false);
  const observedParserRun = useRef(lastParserRun);
  const configured = settings?.configured;
  const hasNewKey = Boolean(apiKey.trim());

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { cache: 'no-store', signal: controller.signal })
      .then(readResponse<SettingsResponse>)
      .then((data) => {
        setSettings(data);
        setModel(data.model ?? '');
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) {
          setError(failure instanceof Error ? failure.message : 'Не удалось загрузить настройки.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (lastParserRun > observedParserRun.current) balanceRefreshPending.current = true;
    observedParserRun.current = lastParserRun;
    if (parserRunning) {
      balanceRefreshPending.current = true;
      return;
    }
    if (!balanceRefreshPending.current || loading || action || !configured) return;

    const controller = new AbortController();
    fetch(`${endpoint}?balance=1`, {
      cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
    })
      .then(readResponse<BalanceResponse>)
      .then((data) => {
        if (controller.signal.aborted) return;
        setSettings(current => mergeBalance(current, data));
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setSettings(current => mergeBalance(current, { balanceError: 'Не удалось обновить остаток после прохода.' }));
      })
      .finally(() => {
        if (!controller.signal.aborted) balanceRefreshPending.current = false;
      });

    return () => controller.abort();
  }, [action, configured, lastParserRun, loading, parserRunning]);

  async function submit(nextAction: Action) {
    setAction(nextAction);
    setError('');
    setStatus('');

    try {
      const testsModel = nextAction === 'test-model' || nextAction === 'connect-with-model';
      const replacesKey = nextAction === 'connect' || nextAction === 'connect-with-model';
      const response = nextAction === 'refresh-balance'
        ? await fetch(`${endpoint}?balance=1`, { cache: 'no-store', signal: AbortSignal.timeout(15_000) })
        : await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(testsModel ? 90_000 : 15_000),
            body: JSON.stringify({ action: nextAction, model, ...(replacesKey ? { apiKey } : {}) }),
          });

      if (nextAction === 'test-model') {
        const { totalTokens } = await readResponse<{ success: true; totalTokens?: number | null }>(response);
        balanceRefreshPending.current = true;
        setStatus(typeof totalTokens === 'number'
          ? `Модель ответила. Токенов в отчёте модели — ${formatTokens.format(totalTokens)}.`
          : 'Модель ответила. Число токенов провайдер не передал.');
        return;
      }

      if (nextAction === 'refresh-balance') {
        const data = await readResponse<BalanceResponse>(response);
        setSettings(current => mergeBalance(current, data));
        return;
      }

      const data = await readResponse<SettingsResponse & { totalTokens?: number | null }>(response);
      setSettings(current => nextAction === 'save-model' ? { ...current, error: undefined, ...data } : data);
      setModel(data.model ?? '');
      if (replacesKey) {
        setApiKey('');
        if (nextAction === 'connect-with-model') {
          balanceRefreshPending.current = true;
          setStatus(typeof data.totalTokens === 'number'
            ? `Модель ответила, новый ключ сохранён. Токенов в отчёте модели — ${formatTokens.format(data.totalTokens)}.`
            : 'Модель ответила, новый ключ сохранён.');
        } else {
          setStatus(data.models.length
            ? 'Ключ проверен и сохранён.'
            : 'Ключ сохранён. PositionAPI пока не предоставил доступных моделей.');
        }
      } else {
        setStatus('Модель сохранена.');
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Не удалось выполнить запрос.');
    } finally {
      setAction(null);
    }
  }

  const disabled = loading || action !== null;
  const hasModels = Boolean(settings?.models.length);
  const balance = settings?.balance;

  return (
    <section className="space-y-3 border-t border-zinc-700 pt-4" aria-labelledby="position-api-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="position-api-title" className="text-[10px] font-bold uppercase tracking-widest text-white">
          PositionAPI
        </h2>
        {settings?.configured && (
          <span className={settings.error || hasNewKey ? 'text-xs text-zinc-400' : 'text-xs text-green-400'}>
            {hasNewKey ? 'Новый ключ ещё не сохранён' : settings.error ? 'Ключ сохранён' : 'Ключ проверен'}
          </span>
        )}
      </div>

      <label htmlFor="position-api-key" className="block text-xs text-zinc-300">API-ключ PositionAPI</label>
      <div className="flex flex-wrap items-stretch gap-2 sm:flex-nowrap">
        <input
          id="position-api-key"
          type="password"
          className={inputClass}
          value={apiKey}
          onChange={(event) => {
            setApiKey(event.target.value);
            setError('');
            setStatus('');
          }}
          autoComplete="new-password"
          spellCheck={false}
          maxLength={512}
          placeholder={settings?.configured ? 'Введите новый ключ для замены' : 'sk-…'}
          disabled={disabled}
        />
        <button
          type="button"
          className={buttonClass}
          disabled={disabled || !hasNewKey}
          onClick={() => void submit('connect')}
        >
          {action === 'connect' ? 'Проверяем…' : 'Проверить и сохранить'}
        </button>
      </div>

      {settings && !settings.configured && <p className="text-xs text-amber-300">Сохраните ключ, чтобы подключить PositionAPI к парсингу.</p>}
      {settings?.configured && !settings.model && !settings.error && (
        <p className="text-xs text-amber-300">Ключ подключён. Выберите модель и нажмите «Сохранить модель», чтобы ИИ использовался при парсинге.</p>
      )}
      {settings?.configured && (
        <>
          <label htmlFor="position-api-model" className="block text-xs text-zinc-300">Модель</label>
          <select
            id="position-api-model"
            className={inputClass}
            disabled={disabled || !hasModels}
            value={model}
            onChange={(event) => setModel(event.target.value)}
          >
            <option value="">{hasModels ? 'Выберите модель' : 'Список моделей недоступен'}</option>
            {settings.model && !settings.models.includes(settings.model) && <option value={settings.model}>{settings.model}</option>}
            {settings.models.map((id) => <option key={id} value={id}>{id}</option>)}
          </select>
          {settings.model && <p className="break-all text-xs text-zinc-300">Сохранённая модель: {settings.model}</p>}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={buttonClass}
              disabled={disabled || hasNewKey || !settings.models.includes(model) || model === settings.model}
              onClick={() => void submit('save-model')}
            >
              {action === 'save-model' ? 'Сохраняем…' : 'Сохранить модель'}
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={disabled || !model || (!hasNewKey && model !== settings.model)}
              onClick={() => void submit(hasNewKey ? 'connect-with-model' : 'test-model')}
            >
              {action === 'test-model' || action === 'connect-with-model'
                ? 'Ждём ответ…'
                : hasNewKey ? 'Тест модели и сохранение ключа' : 'Тест модели'}
            </button>
          </div>
          {hasNewKey && model && <p className="text-xs text-zinc-400">Тест отправит короткий запрос к выбранной модели и может потратить токены.</p>}
          <div className="space-y-2 rounded-lg border border-zinc-700 px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <span className="font-semibold text-zinc-200">{balance && settings.balanceError ? 'Последний полученный остаток' : 'Остаток токенов'}{hasNewKey ? ' сохранённого ключа' : ''}</span>
              <button type="button" className="text-accent underline disabled:opacity-50" disabled={disabled} onClick={() => void submit('refresh-balance')}>
                {action === 'refresh-balance' ? 'Обновляем…' : 'Обновить'}
              </button>
            </div>
            {balance && (
              <>
                <p className="font-semibold tabular-nums text-white">{formatTokens.format(balance.remaining)} из {formatTokens.format(balance.quota)}</p>
                {balance.quota > 0 && (
                  <div role="progressbar" aria-label="Остаток токенов PositionAPI" aria-valuenow={Math.min(balance.remaining, balance.quota)} aria-valuemax={balance.quota} className="h-1.5 overflow-hidden rounded-full bg-zinc-800">
                    <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, balance.remaining / balance.quota * 100)}%` }} />
                  </div>
                )}
                <p className="tabular-nums text-zinc-400">Потрачено {formatTokens.format(balance.used)}</p>
              </>
            )}
            {settings.balanceError && <p className="text-zinc-400">{settings.balanceError}</p>}
            {!balance && !settings.balanceError && <p className="text-zinc-400">Для этого ключа нет данных о пакете токенов.</p>}
            <a className="text-accent underline" href="https://positionapi.top/check" target="_blank" rel="noreferrer">Проверить на PositionAPI</a>
          </div>
        </>
      )}
      {loading && <p className="text-xs text-zinc-300" role="status">Загружаем настройки PositionAPI…</p>}
      {status && <p className="text-xs text-green-400" role="status">{status}</p>}
      {settings?.error && <p className="text-xs text-zinc-400">{settings.error}</p>}
      {error && <p className="text-xs text-red-400" role="alert">{error}</p>}
    </section>
  );
}
