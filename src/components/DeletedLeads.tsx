'use client';

import { useEffect, useState } from 'react';

type DeletedLead = {
  id: string;
  title: string;
  categoryName: string;
  reason: string;
  hiddenAt: string;
  removedAt: string | null;
};

const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'short',
});

export function DeletedLeads({ query }: { query: string }) {
  const [rows, setRows] = useState<DeletedLead[]>([]);
  const [cursor, setCursor] = useState('');
  const [next, setNext] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(false);
    async function load() {
      try {
        const params = new URLSearchParams({ view: 'deleted', q: query, cursor });
        const response = await fetch('/api/admin/leads?' + params, {
          cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
        });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (controller.signal.aborted) return;
        setRows(previous => cursor ? [...previous, ...data.rows] : data.rows);
        setNext(data.next);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    const timer = setTimeout(load, query ? 250 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, cursor, attempt]);

  return <section aria-label="История удаления" className="space-y-3 p-4 text-sm text-zinc-400">
    {rows.map(row => <article key={row.id} className="border-b border-zinc-800 pb-3">
      <h4 className="font-bold text-zinc-300">{row.title}</h4>
      <p>{row.categoryName} · ID {row.id.slice(0, 8)}</p>
      <p>{row.reason} · Снят с показа {dateFormat.format(new Date(row.hiddenAt))} МСК</p>
      <p>{row.removedAt ? 'Удалён из базы ' + dateFormat.format(new Date(row.removedAt)) + ' МСК' : 'Запись в архиве'}</p>
    </article>)}
    {loading && <p role="status">Загрузка истории…</p>}
    {error && <button onClick={() => setAttempt(n => n + 1)}>Ошибка загрузки. Повторить</button>}
    {!loading && !error && !rows.length && <p>Записей об удалении не найдено.</p>}
    {!loading && !error && next && <button className="text-accent" onClick={() => setCursor(next)}>Показать ещё</button>}
  </section>;
}
