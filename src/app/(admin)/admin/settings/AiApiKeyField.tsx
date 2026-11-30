'use client';

import { useState } from 'react';
import { Eye, EyeOff, KeyRound, Loader2, Zap } from 'lucide-react';
import { SECRET_MASK } from '@/lib/security/secret-mask';

interface AiApiKeyFieldProps {
  id: string;
  label: string;
  endpoint: string;
  value: string;
  saved: boolean;
  savedKeyUnreadable?: boolean;
  disabled?: boolean;
  checking: boolean;
  canVerify: boolean;
  onChange: (value: string) => void;
  onVerify: () => void;
}

export function AiApiKeyField({
  id, label, endpoint, value, saved, savedKeyUnreadable, disabled, checking, canVerify, onChange, onVerify,
}: AiApiKeyFieldProps) {
  const [showDraft, setShowDraft] = useState(false);
  const [revealedKey, setRevealedKey] = useState('');
  const [revealing, setRevealing] = useState(false);
  const [error, setError] = useState('');
  const visible = value ? showDraft : Boolean(revealedKey);
  const visibilityLabel = visible ? 'Скрыть ключ' : 'Показать ключ';

  async function toggleVisibility() {
    setError('');
    if (value) {
      setShowDraft(!showDraft);
      return;
    }
    if (revealedKey) {
      setRevealedKey('');
      return;
    }
    setRevealing(true);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({ action: 'reveal' }),
      });
      const data = await response.json();
      if (!response.ok || typeof data?.apiKey !== 'string' || !data.apiKey) {
        throw new Error(data?.error || 'Не удалось показать сохранённый ключ.');
      }
      setRevealedKey(data.apiKey);
    } catch (failure) {
      setError(failure instanceof Error && failure.name === 'Error'
        ? failure.message : 'Не удалось показать сохранённый ключ.');
    } finally {
      setRevealing(false);
    }
  }

  return (
    <div className="space-y-2">
      <label htmlFor={id} className="block text-xs text-zinc-300">{label}</label>
      <div className="flex items-stretch gap-2">
        <div className="relative min-w-0 flex-1">
          <KeyRound aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-500" size={13} />
          <input
            id={id}
            type={visible ? 'text' : 'password'}
            value={value || revealedKey}
            readOnly={Boolean(revealedKey)}
            placeholder={saved ? SECRET_MASK : 'Введите API-ключ'}
            autoComplete="new-password"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={512}
            disabled={disabled || revealing}
            onChange={event => {
              if (!event.target.value) setShowDraft(false);
              setError('');
              onChange(event.target.value);
            }}
            className="h-9 w-full rounded-lg border border-zinc-700 bg-zinc-950 pl-8 pr-9 text-xs font-medium text-white placeholder:text-zinc-400 focus-visible:outline focus-visible:outline-1 focus-visible:outline-white"
          />
          <button
            type="button"
            title={visibilityLabel}
            aria-label={visibilityLabel}
            aria-controls={id}
            disabled={revealing || (!visible && (disabled || (!value && (!saved || savedKeyUnreadable))))}
            onClick={() => void toggleVisibility()}
            className="absolute inset-y-0 right-0 grid w-9 place-items-center rounded-r-lg text-zinc-400 hover:text-white disabled:opacity-40"
          >
            {revealing ? <Loader2 aria-hidden="true" className="animate-spin" size={14} />
              : visible ? <EyeOff aria-hidden="true" size={14} /> : <Eye aria-hidden="true" size={14} />}
          </button>
        </div>
        <button
          type="button"
          disabled={disabled || revealing || !canVerify}
          onClick={() => {
            setShowDraft(false);
            setRevealedKey('');
            setError('');
            onVerify();
          }}
          className="flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-2 text-[10px] font-bold uppercase text-white hover:bg-zinc-800 disabled:opacity-50 sm:px-3"
        >
          {checking ? <Loader2 aria-hidden="true" className="animate-spin" size={13} /> : <Zap aria-hidden="true" size={13} />}
          {checking ? 'Проверка…' : 'Проверить'}
        </button>
      </div>
      {error && <p className="text-xs text-red-400" role="alert">{error}</p>}
    </div>
  );
}
