'use client';

import React, { useState } from 'react';
import { AlertCircle, CheckCircle, Cpu, Send } from 'lucide-react';

type IngestResult =
  | { kind: 'success'; message: string }
  | { kind: 'ignored'; message: string }
  | { kind: 'error'; message: string };

export const LeadIngestMock = () => {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<IngestResult | null>(null);

  const handleIngest = async () => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch('/api/admin/ingest-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: trimmed }),
        signal: AbortSignal.timeout(20_000),
      });
      const data = await res.json().catch(() => null) as {
        status?: string;
        message?: string;
        error?: string;
      } | null;

      if (!res.ok) {
        throw new Error(data?.error || `Ошибка сервера (${res.status})`);
      }
      if (data?.status === 'success') {
        setResult({ kind: 'success', message: data.message || 'Материал добавлен' });
        setText('');
        return;
      }
      if (data?.status === 'ignored') {
        setResult({ kind: 'ignored', message: data.message || 'Сообщение отклонено правилами отбора' });
        return;
      }
      throw new Error('Сервер вернул неожиданный ответ');
    } catch (error) {
      setResult({
        kind: 'error',
        message: error instanceof Error ? error.message : 'Не удалось выполнить проверку',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col space-y-3 rounded-xl border border-zinc-700 bg-zinc-900 p-3 sm:p-4">
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 border border-zinc-700 bg-zinc-950 flex items-center justify-center text-accent">
          <Cpu size={14} />
        </div>
        <h3 className="font-bold text-[10px] uppercase tracking-[0.2em] text-zinc-400">AI ПАРСЕР (ТЕСТ)</h3>
      </div>

      <textarea
        value={text}
        onChange={(e) => { setText(e.target.value); setResult(null); }}
        disabled={busy}
        placeholder="Вставьте сырой текст заказа (например: 'нужен электрик в москве починить розетку +79991234567')"
        className="h-28 w-full rounded-lg border border-zinc-700 bg-zinc-950 p-3 text-sm text-white focus:border-accent focus:outline-none disabled:opacity-50"
      />

      {result && (
        <div
          role={result.kind === 'error' ? 'alert' : 'status'}
          className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
            result.kind === 'success'
              ? 'border-green-700 bg-green-950/60 text-green-300'
              : result.kind === 'ignored'
                ? 'border-amber-700 bg-amber-950/60 text-amber-200'
                : 'border-red-700 bg-red-950/60 text-red-300'
          }`}
        >
          {result.kind === 'success' ? <CheckCircle size={14} className="mt-0.5 shrink-0" /> : <AlertCircle size={14} className="mt-0.5 shrink-0" />}
          <span>{result.message}</span>
        </div>
      )}

      <button
        type="button"
        onClick={handleIngest}
        disabled={busy || !text.trim()}
        className="flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-accent px-3 py-2 text-sm font-bold text-black transition-colors hover:brightness-95 disabled:opacity-50"
      >
        {busy ? (
          'Обработка...'
        ) : (
          <>
            <Send size={18} />
            Отправить в обработку
          </>
        )}
      </button>
    </div>
  );
};
