'use client';

import { createContext, useEffect, useRef, useState } from 'react';
import { Square, Volume2 } from 'lucide-react';
import { playPublicationSpeech, primePublicationVoices, publicationSpeechText } from '@/lib/publication-speech';

export const PublicationSpeechEnabled = createContext(true);

const guidance = {
  unavailable: 'Этот браузер не поддерживает озвучку. Попробуйте открыть карточку в другом браузере.',
  voice: 'Браузер не нашёл русский голос на устройстве. Проверьте настройки синтеза речи или откройте карточку в другом браузере.',
  failed: 'Не удалось воспроизвести озвучку. Она зависит от браузера и устройства. Попробуйте открыть карточку во внешнем браузере.',
};

export function PublicationSpeechButton({ title, body, contactHidden, emphasized }: {
  title: string;
  body: string;
  contactHidden: boolean;
  emphasized: boolean;
}) {
  const [playing, setPlaying] = useState(false);
  const [notice, setNotice] = useState('');
  const stop = useRef<(() => void) | null>(null);

  useEffect(() => {
    primePublicationVoices();
    return () => stop.current?.();
  }, []);

  if (!title.trim() && !body.trim()) return null;

  const toggle = () => {
    if (stop.current) {
      stop.current();
      return;
    }
    setNotice('');
    const text = publicationSpeechText(title, body, contactHidden);
    if (!text) {
      setNotice('В карточке нет текста для озвучки.');
      return;
    }
    try {
      stop.current = playPublicationSpeech(text, error => {
        stop.current = null;
        setPlaying(false);
        if (error) setNotice(guidance[error]);
      });
      setPlaying(Boolean(stop.current));
    } catch {
      setNotice(guidance.failed);
    }
  };

  return <div>
    <button type="button" onClick={toggle}
      className={`mb-4 inline-flex min-h-9 items-center gap-1.5 rounded border px-2.5 text-xs font-semibold text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${emphasized || playing ? 'border-black bg-accent' : 'border-zinc-300 bg-white hover:bg-zinc-100'}`}>
      {playing ? <Square size={14} aria-hidden="true" /> : <Volume2 size={15} aria-hidden="true" />}
      {playing ? 'Остановить' : 'Озвучка'}
    </button>
    {notice && <p role="status" className="mb-4 text-xs text-zinc-600">{notice}</p>}
  </div>;
}
