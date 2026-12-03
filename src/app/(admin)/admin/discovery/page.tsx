'use client';

import { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, Pause, Play, Plus, Search, Trash2, X } from 'lucide-react';

type Chat = {
  id: string; url: string; name: string | null; provider: string; status: string;
  active: boolean; score: number; discoveryCount: number; lastDiscoveredAt: string;
  lastCheckedAt: string | null; lastError: string | null;
};
type Run = { id: string; status: string; queries: number; candidates: number; activated: number; error: string | null; startedAt: string };

const sourceStatuses: Record<string, string> = {
  ACTIVE: 'Активен',
  PENDING: 'На проверке',
  REJECTED: 'Отклонён',
};
const runStatuses: Record<string, string> = {
  RUNNING: 'Выполняется',
  SUCCESS: 'Завершён',
  PARTIAL: 'Частично завершён',
  SKIPPED: 'Пропущен',
  FAILED: 'Ошибка',
};

export default function DiscoveryPage() {
  const [chats, setChats] = useState<Chat[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/discovery/chats', { cache: 'no-store' });
      if (!response.ok) throw new Error('Не удалось загрузить источники');
      const data = await response.json() as { chats: Chat[]; runs: Run[] };
      setChats(data.chats); setRuns(data.runs); setError('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Ошибка загрузки'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const run = async () => {
    setRunning(true); setError('');
    try {
      const response = await fetch('/api/admin/discovery/run', { method: 'POST' });
      const data = await response.json() as { message?: string; error?: string };
      if (!response.ok) throw new Error(data.message || data.error || 'Поиск завершился с ошибкой');
      await load();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Ошибка поиска'); }
    finally { setRunning(false); }
  };

  const add = async () => {
    if (!url.trim()) return;
    const response = await fetch('/api/admin/discovery/chats', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }),
    });
    const data = await response.json() as { error?: string };
    if (!response.ok) { setError(data.error || 'Не удалось добавить чат'); return; }
    setUrl(''); await load();
  };

  const setStatus = async (id: string, status: 'ACTIVE' | 'PENDING' | 'REJECTED') => {
    const response = await fetch('/api/admin/discovery/chats', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, status }),
    });
    if (!response.ok) { setError('Не удалось изменить статус'); return; }
    await load();
  };

  const deleteChat = async (id: string, name: string | null) => {
    if (!confirm(`Удалить источник «${name || 'MAX-чат'}»?`)) return;
    const response = await fetch('/api/admin/discovery/chats', {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }),
    });
    if (!response.ok) { setError('Не удалось удалить источник'); return; }
    await load();
  };

  return (
    <div className="admin-page">
      <div className="admin-page-header">
        <div className="flex flex-wrap items-center gap-3 sm:gap-4">
          <div className="bg-accent border border-zinc-700 p-2.5 text-black rounded-lg">
            <Search size={20} />
          </div>
          <h1 className="text-xs sm:text-sm font-bold tracking-widest text-white uppercase leading-none">ДЕТЕКТИВ</h1>
        </div>
        <button
          onClick={() => void run()}
          disabled={running}
          className="flex min-h-11 items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-950 px-3 text-xs font-bold text-accent transition-colors hover:bg-zinc-800 disabled:opacity-60"
        >
          {running ? <Loader2 className="animate-spin" size={12} /> : <Search size={12} />}
          <span>{running ? 'Идёт поиск…' : 'Запустить поиск'}</span>
        </button>
      </div>
      {error && <div className="rounded-xl border border-red-700 bg-red-950/40 p-4 text-sm text-red-200">{error}</div>}
      <details className="rounded-xl border border-zinc-700 bg-zinc-900 p-3 text-sm sm:p-4">
        <summary className="cursor-pointer font-bold">Как пользоваться «Детективом»</summary>
        <p className="mt-2 text-zinc-300">Здесь можно искать и добавлять чаты и каналы MAX, из которых приложение будет собирать публикации.</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-zinc-300">
          <li>Если ссылка уже есть, вставьте её в поле «Ссылка на чат или канал MAX» и нажмите «Добавить». Новый источник, добавленный вручную, сразу становится активным.</li>
          <li>Если ссылки нет, нажмите «Запустить поиск». Поиск по Google или VK работает, когда соответствующий сервис подключён на сервере. Итог и ошибки видны в блоке «Последние запуски».</li>
          <li>В списке «Источники» откройте ссылку и проверьте содержимое чата. Галочка активирует источник, кнопка «На проверку» приостанавливает сбор, крестик отклоняет источник. Поиск может автоматически активировать источники с высокой оценкой.</li>
        </ol>
        <p className="mt-2 text-zinc-400">Активный источник попадёт в очередь парсера. Публикации будут прочитаны при запуске сбора, если у подключённого аккаунта есть доступ к чату.</p>
      </details>
      <section className="flex flex-col rounded-xl border border-zinc-700 bg-zinc-900 overflow-hidden shadow-lg">
        <div className="flex items-center gap-3 p-3 sm:p-4 border-b border-zinc-800">
           <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 flex items-center justify-center text-zinc-400">
              <Plus size={14} />
           </div>
           <h3 className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-400">ДОБАВИТЬ MAX-ЧАТ ВРУЧНУЮ</h3>
        </div>
        <form className="space-y-2 p-3 sm:p-4" onSubmit={event => { event.preventDefault(); void add(); }}>
          <label htmlFor="discovery-source-url" className="text-sm font-bold">Ссылка на чат или канал MAX</label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input id="discovery-source-url" value={url} onChange={event => setUrl(event.target.value)} placeholder="https://max.ru/..."
              inputMode="url" className="min-h-11 min-w-0 flex-1 rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white focus:border-accent" />
            <button type="submit" disabled={!url.trim()} className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-zinc-700 px-4 text-sm font-bold hover:border-accent disabled:opacity-50">
              <Plus size={16} /> Добавить
            </button>
          </div>
        </form>
      </section>
      <section className="flex flex-col rounded-xl border border-zinc-700 bg-zinc-900 overflow-hidden shadow-lg">
        <div className="flex items-center justify-between p-3 sm:p-4 border-b border-zinc-800">
           <div className="flex items-center gap-3">
             <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 flex items-center justify-center text-zinc-400">
                <Search size={14} />
             </div>
             <h3 className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-400">ИСТОЧНИКИ: {chats.length}</h3>
           </div>
        </div>
        <div className="p-0">
          {loading ? <div className="p-3 sm:p-4 text-zinc-400 font-bold uppercase tracking-widest text-xs">Загрузка…</div> : chats.length === 0 ? <div className="p-3 sm:p-4 text-zinc-500 font-bold uppercase tracking-widest text-xs">Источники пока не найдены</div> : <div className="divide-y divide-zinc-800/50">{chats.map((chat) => (
            <div key={chat.id} className="grid min-w-0 gap-3 p-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:p-4 hover:bg-zinc-800/30 transition-colors">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-sm font-bold text-white">{chat.name || 'MAX-чат'}</span>
                  <span className="rounded border border-zinc-700 px-2 py-0.5 text-[11px] text-zinc-300">{sourceStatuses[chat.status] ?? chat.status}</span>
                  <span className="text-[11px] text-accent">Оценка {chat.score}</span>
                </div>
                <a href={chat.url} target="_blank" rel="noreferrer" className="block text-xs text-zinc-400 underline hover:text-white">{chat.url}</a>
                <p className="text-[11px] text-zinc-400">{chat.provider} · Совпадений {chat.discoveryCount} · {new Date(chat.lastDiscoveredAt).toLocaleString('ru-RU')}</p>
                {chat.lastError && <p className="text-xs text-red-300">{chat.lastError}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button aria-label="Активировать" title="Активировать" onClick={() => void setStatus(chat.id, 'ACTIVE')} className="grid size-11 place-items-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-green-500 hover:text-green-400"><Check size={16} /></button>
                <button aria-label="На проверку" title="На проверку" onClick={() => void setStatus(chat.id, 'PENDING')} className="grid size-11 place-items-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-yellow-500 hover:text-yellow-400"><Pause size={16} /></button>
                <button aria-label="Отклонить" title="Отклонить" onClick={() => void setStatus(chat.id, 'REJECTED')} className="grid size-11 place-items-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-red-500 hover:text-red-400"><X size={16} /></button>
                <button aria-label="Удалить навсегда" title="Удалить навсегда" onClick={() => void deleteChat(chat.id, chat.name)} className="grid size-11 place-items-center rounded-lg border border-zinc-700 bg-zinc-800 text-zinc-300 hover:border-red-600 hover:text-red-400"><Trash2 size={16} /></button>
              </div>
            </div>
          ))}</div>}
        </div>
      </section>
      <section className="flex flex-col rounded-xl border border-zinc-700 bg-zinc-900 overflow-hidden shadow-lg">
        <div className="flex items-center gap-3 p-3 sm:p-4 border-b border-zinc-800">
           <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 flex items-center justify-center text-zinc-400">
              <Play size={14} />
           </div>
           <h3 className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-400">ПОСЛЕДНИЕ ЗАПУСКИ</h3>
        </div>
        <div className="p-3 sm:p-4">
          {runs.length === 0 && <p className="text-sm text-zinc-400">Здесь появятся результаты запусков поиска.</p>}
          <ul className="space-y-2">
            {runs.slice(0, 10).map(item => <li key={item.id} className="space-y-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="font-bold">{new Date(item.startedAt).toLocaleString('ru-RU')} · {runStatuses[item.status] ?? item.status}</span>
                <span className="text-zinc-400">Запросов {item.queries} · Найдено {item.candidates} · Активировано {item.activated}</span>
              </div>
              {item.error && <p className="text-red-300">{item.error}</p>}
            </li>)}
          </ul>
        </div>
      </section>
    </div>
  );
}
