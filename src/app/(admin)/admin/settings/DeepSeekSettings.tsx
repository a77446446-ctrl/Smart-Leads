'use client';

import { useState } from 'react';
import { SECRET_MASK } from '@/lib/security/secret-mask';
import { AiApiKeyField } from './AiApiKeyField';

const endpoint = '/api/admin/settings/verify-ai';

export function DeepSeekSettings({ saved, onKeySaved }: { saved: boolean; onKeySaved: () => void }) {
  const [apiKey, setApiKey] = useState('');
  const [checking, setChecking] = useState(false);
  const [status, setStatus] = useState<{ success: boolean; message: string } | null>(null);

  async function verifyKey() {
    const newKey = apiKey.trim();
    setChecking(true);
    setStatus(null);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ action: newKey ? 'connect' : 'verify', apiKey: newKey || SECRET_MASK }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.success !== true) {
        setStatus({ success: false, message: data?.message || data?.error || 'Не удалось проверить ключ DeepSeek.' });
        return;
      }
      if (newKey) {
        setApiKey('');
        onKeySaved();
      }
      setStatus({ success: true, message: data.message });
    } catch {
      setStatus({ success: false, message: 'Не удалось проверить ключ DeepSeek. Повторите попытку.' });
    } finally {
      setChecking(false);
    }
  }

  return (
    <section className="space-y-3 border-t border-zinc-700 pt-4" aria-labelledby="deepseek-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="deepseek-title" className="text-[10px] font-bold uppercase tracking-widest text-white">DeepSeek</h2>
        {saved && <span className="text-xs text-zinc-300">{apiKey.trim() ? 'Новый ключ ещё не сохранён' : 'Ключ сохранён'}</span>}
      </div>
      <AiApiKeyField
        id="deepseek-api-key"
        label="API-ключ ИИ DeepSeek"
        endpoint={endpoint}
        value={apiKey}
        saved={saved}
        checking={checking}
        disabled={checking}
        canVerify={Boolean(apiKey.trim()) || saved}
        onChange={value => {
          setApiKey(value);
          setStatus(null);
        }}
        onVerify={() => void verifyKey()}
      />
      {status && (
        <p className={status.success ? 'text-xs text-green-400' : 'text-xs text-red-400'} role={status.success ? 'status' : 'alert'}>
          {status.message}
        </p>
      )}
    </section>
  );
}
