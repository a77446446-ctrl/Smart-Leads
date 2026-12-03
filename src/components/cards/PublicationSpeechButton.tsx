'use client';

import { createContext, useEffect, useRef, useState } from 'react';
import { Square, Volume2 } from 'lucide-react';
import { playPublicationSpeech, primePublicationVoices, publicationSpeechText } from '@/lib/publication-speech';

export const PublicationSpeechEnabled = createContext(true);

const guidance = {
  unavailable: 'Этот браузер не поддерживает озвучку. Попробуйте открыть карточку в другом браузере.',
  voice: 'Браузеру недоступен русский голос. Проверьте настройки синтеза речи или откройте карточку в другом браузере.',
  failed: 'Не удалось воспроизвести озвучку. Она зависит от браузера и устройства. Попробуйте открыть карточку во внешнем браузере.',
};
const androidVoiceHelp = 'Браузеру недоступен русский голос. В настройках телефона найдите «Синтез речи» и установите голос «Русский». Если голос уже установлен, откройте карточку в Chrome.';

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
        if (error) setNotice(error === 'voice' && /Android/i.test(navigator.userAgent) ? androidVoiceHelp : guidance[error]);
      });
      setPlaying(Boolean(stop.current));
    } catch {
      setNotice(guidance.failed);
    }
  };

  return <>
    <button type="button" onClick={toggle}
      className={`col-start-2 mb-4 inline-flex min-h-9 items-center justify-self-end gap-1.5 text-xs font-semibold underline underline-offset-4 hover:text-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${emphasized || playing ? 'text-blue-800 decoration-blue-400' : 'text-zinc-700 decoration-zinc-300'}`}>
      {playing ? <Square size={14} aria-hidden="true" className="shrink-0 text-blue-700" /> : <Volume2 size={15} aria-hidden="true" className="shrink-0 text-blue-700" />}
      <span>{playing ? 'Остановить' : 'Озвучка'}</span>
    </button>
    {notice && <p role="status" className="col-span-2 -mt-2 mb-4 text-xs text-zinc-600">{notice}</p>}
  </>;
}
