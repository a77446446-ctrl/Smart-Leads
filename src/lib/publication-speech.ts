import { redactContactInfo } from './redact-contact.ts';

const CHUNK_SIZE = 190;
let stopPlaying: (() => void) | null = null;
let primed = false;

export function primePublicationVoices() {
  if (primed || !window.speechSynthesis) return;
  primed = true;
  try { window.speechSynthesis.getVoices(); }
  catch { /* При нажатии кнопки показываем сообщение об ошибке. */ }
}

export function publicationSpeechText(title: string, body: string, contactHidden: boolean): string {
  const clean = (text: string) => (contactHidden ? redactContactInfo(text) : text)
    .replace(/\[(?:контакт скрыт(?::(?:phone|link|yandex))?|ссылка скрыта)\]/giu, ' ')
    .replace(/(?:https?:\/\/|www\.)[^\s]+/giu, ' ')
    .trim();
  const headline = clean(title);
  const lines = clean(body).split(/\r?\n/u);
  const normalize = (text: string) => text.replace(/\s+/gu, ' ').trim().replace(/[.:!?…]+$/u, '').toLowerCase();
  if (headline && normalize(lines[0]) === normalize(headline)) lines.shift();
  const bodyText = lines.join('\n').trim();
  return [headline, bodyText].filter(Boolean).join(/[.!?…]$/u.test(headline) ? ' ' : '. ');
}

function speechChunks(text: string): string[] {
  const words = text.split(/\s+/u);
  const chunks: string[] = [];
  let chunk = '';
  for (const word of words) {
    if (chunk && chunk.length + word.length + 1 > CHUNK_SIZE) {
      chunks.push(chunk);
      chunk = '';
    }
    chunk += (chunk ? ' ' : '') + word;
  }
  if (chunk) chunks.push(chunk);
  return chunks;
}

type SpeechResult = 'unavailable' | 'voice' | 'failed';

export function playPublicationSpeech(text: string, onFinish: (error?: SpeechResult) => void): (() => void) | null {
  const synth = window.speechSynthesis;
  if (!synth || typeof window.SpeechSynthesisUtterance !== 'function') {
    onFinish('unavailable');
    return null;
  }
  const voice = synth.getVoices().find(entry => entry.localService && /^ru(?:-|$)/i.test(entry.lang));
  if (!voice) {
    onFinish('voice');
    return null;
  }

  stopPlaying?.();
  const chunks = speechChunks(text)[Symbol.iterator]();
  let timer: ReturnType<typeof setTimeout>;
  let current: SpeechSynthesisUtterance | null = null;

  const finish = (error?: SpeechResult, cancel = false) => {
    if (stopPlaying !== stop) return;
    clearTimeout(timer);
    stopPlaying = null;
    current = null;
    if (cancel) synth.cancel();
    onFinish(error);
  };
  const stop = () => finish(undefined, true);

  const speakNext = () => {
    const next = chunks.next();
    if (next.done) return finish();
    const utterance = new window.SpeechSynthesisUtterance(next.value);
    current = utterance;
    utterance.lang = voice.lang;
    utterance.voice = voice;
    const isCurrent = () => current === utterance;
    timer = setTimeout(() => finish('failed', true), 6000);
    utterance.onstart = () => { if (isCurrent()) clearTimeout(timer); };
    utterance.onend = () => {
      if (!isCurrent()) return;
      clearTimeout(timer);
      speakNext();
    };
    utterance.onerror = () => { if (isCurrent()) finish('failed', true); };
    try { synth.speak(utterance); }
    catch { finish('failed', true); }
  };
  stopPlaying = stop;
  speakNext();
  return stopPlaying === stop ? stop : null;
}
