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

  return <div className="col-start-2 flex min-w-0 flex-col items-end text-right">
    <button type="button" onClick={toggle}
      className={`mb-4 inline-flex min-h-9 items-center gap-1.5 rounded border px-2.5 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${emphasized || playing ? 'border-blue-700 bg-blue-700 text-white hover:bg-blue-800' : 'border-blue-300 bg-blue-50 text-blue-900 hover:bg-blue-100'}`}>
      {playing ? <Square size={14} aria-hidden="true" className="shrink-0" /> : <Volume2 size={15} aria-hidden="true" className={`shrink-0 ${emphasized ? 'text-white' : 'text-blue-700'}`} />}
      {playing ? 'Остановить' : 'Озвучка'}
    </button>
    {notice && <p role="status" className="mb-4 text-xs text-zinc-600">{notice}</p>}
  </div>;
}
