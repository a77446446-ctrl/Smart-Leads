'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronDown } from 'lucide-react';
import { APPLICATION_THEMES, ApplicationThemeId, isApplicationThemeId } from '@/lib/application-theme';

export function ApplicationThemeSettings({ onSaved }: { onSaved: (theme: ApplicationThemeId | null) => void }) {
  const router = useRouter();
  const [selected, setSelected] = useState<ApplicationThemeId | ''>('');
  const [saved, setSaved] = useState<ApplicationThemeId | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoaded(false);
    setError('');
    async function load() {
      try {
        const response = await fetch('/api/admin/application-theme', { cache: 'no-store', signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Не удалось загрузить тему.');
        if (data.theme !== null && !isApplicationThemeId(data.theme)) throw new Error('Сервер вернул неизвестную тему.');
        if (controller.signal.aborted) return;
        setSaved(data.theme);
        setSelected(data.theme ?? '');
        onSaved(data.theme);
        setLoaded(true);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Не удалось загрузить тему.');
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt, onSaved]);

  async function save() {
    if (!loaded || busy || !selected || selected === saved) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/admin/application-theme', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme: selected }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Не удалось сохранить тему.');
      if (!isApplicationThemeId(data.theme)) throw new Error('Сервер не подтвердил сохранение темы.');
      setSaved(data.theme);
      setGuideOpen(false);
      onSaved(data.theme);
      router.refresh();
      setMessage('Тема сохранена. Теперь заполните категории ниже.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Не удалось сохранить тему.');
    } finally {
      setBusy(false);
    }
  }

  const example = APPLICATION_THEMES.find(theme => theme.id === selected);
  const current = APPLICATION_THEMES.find(theme => theme.id === saved);
  return (
    <section aria-labelledby="application-theme-heading" className="rounded-xl border border-zinc-700 bg-zinc-900 p-4 sm:p-6 space-y-5">
      <div className="space-y-2">
        <h2 id="application-theme-heading" className="text-base font-bold text-white">Тема приложения</h2>
        <p className="text-sm text-zinc-300">Выберите только одну тему для всего приложения. Категории — это рубрики внутри выбранной темы; добавляйте их в форме ниже.</p>
        <p className="text-sm text-zinc-400">{loaded ? `Сохранённая тема: ${current?.name ?? 'ещё не выбрана'}.` : error ? 'Тема не загружена.' : 'Загрузка темы…'}</p>
      </div>
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {!loaded && error && <button type="button" onClick={() => setAttempt(value => value + 1)} className="text-sm text-accent underline">Повторить загрузку</button>}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="flex-1 space-y-2">
          <label htmlFor="application-theme" className="text-sm text-zinc-300">Одна тема приложения</label>
          <div className="relative">
            <select id="application-theme" value={selected} disabled={!loaded || busy}
              onChange={event => {
                const theme = event.target.value;
                if (!isApplicationThemeId(theme)) return;
                setSelected(theme);
                setGuideOpen(theme !== saved);
                setMessage('');
              }}
              className="w-full appearance-none rounded-lg border border-zinc-700 bg-zinc-950 py-3 pl-3 pr-12 text-sm text-white disabled:opacity-50">
              <option value="" disabled>Выберите тему</option>
              {APPLICATION_THEMES.map(theme => <option key={theme.id} value={theme.id}>{theme.name}</option>)}
            </select>
            <ChevronDown aria-hidden="true" size={14} className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-zinc-500" />
          </div>
        </div>
        <button type="button" onClick={() => void save()} disabled={!loaded || busy || !selected || selected === saved}
          className="self-start sm:self-end rounded-lg bg-accent px-5 py-3 text-sm font-bold text-black disabled:opacity-50">
          {busy ? 'Сохранение…' : 'Сохранить тему'}
        </button>
      </div>
      {selected && selected !== saved && <p className="text-sm text-amber-300">Выбор ещё не сохранён. У каждой темы свой отдельный список категорий: прежние рубрики сохранятся и вернутся при обратном переключении.</p>}
      {message && <p role="status" className="text-sm text-accent">{message}</p>}
      <div className="rounded-lg border border-zinc-700 bg-zinc-950 text-sm text-zinc-300">
        <h3>
          <button type="button" aria-expanded={guideOpen} aria-controls="application-theme-guide"
            className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg px-4 py-2 text-left font-bold text-white hover:bg-zinc-900 focus-visible:outline focus-visible:outline-accent"
            onClick={() => setGuideOpen(open => !open)}>
            Как заполнить категории
            <ChevronDown aria-hidden="true" size={16} className={`shrink-0 text-accent ${guideOpen ? 'rotate-180' : ''}`} />
          </button>
        </h3>
        <div id="application-theme-guide" hidden={!guideOpen} className="space-y-3 px-4 pb-4 pt-1">
          <ol className="list-decimal space-y-2 pl-5">
            <li>Выберите тему и нажмите «Сохранить тему». Несколько тем одновременно выбрать нельзя.</li>
            <li>Добавьте нужные рубрики в разделе ниже. Примеры не создаются автоматически.</li>
            <li>Укажите для каждой категории свои слова-плюсы и слова-минусы и сохраните категорию.</li>
          </ol>
          {example ? <div className="space-y-1">
            <p><strong>{example.name}:</strong> {example.categories.join(', ')}.</p>
            <p>Пример категории: «{example.example}».</p>
            <p>Слова-плюсы: {example.plus}.</p>
            <p>Слова-минусы: {example.minus}.</p>
          </div> : <p>Например: «Новости» → «Спорт», «Авто»; «Аренда и недвижимость» → «Аренда квартир», «Коммерческие помещения».</p>}
        </div>
      </div>
      <p className="text-xs text-zinc-400">Сохранённая тема задаёт оформление ленты и разбор новых сообщений. Новости, события и «Отдам даром» открываются без покупки. Для остальных тем действуют правила доступа к контактам. Фотографии и срок бесплатных публикаций настраиваются у рубрик.</p>
    </section>
  );
}
