'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { LeadCard } from '@/components/cards/LeadCard';
import { themePresentation } from '@/lib/application-theme';
import { savedPublicationsUrl, type PublicTheme } from '@/lib/publication-policy';

type SavedNewsCard = {
  id: string;
  title: string;
  rawText: string;
  city: string;
  category: { name: string };
  publishedAt: string;
  accessMode: 'PUBLIC';
  publicationTheme: PublicTheme;
  isNewsSaved?: true;
  isPublicationSaved?: true;
  media: { id: string; mimeType: string }[];
};

type SavedPage = { items: SavedNewsCard[]; next: string | null };

async function loadSavedPage(theme: PublicTheme, cursor: string | null, signal?: AbortSignal): Promise<SavedPage> {
  const query = cursor ? `${theme === 'news' ? '?' : '&'}before=${encodeURIComponent(cursor)}` : '';
  const response = await fetch(`${savedPublicationsUrl(theme)}${query}`, { cache: 'no-store', signal });
  if (!response.ok) throw new Error();
  return response.json();
}

export function SavedNewsList({ theme }: { theme: PublicTheme }) {
  const presentation = themePresentation(theme);
  const errorMessage = theme === 'news' ? 'Не удалось загрузить сохранённые новости.' : 'Не удалось загрузить сохранённые публикации.';
  const [items, setItems] = useState<SavedNewsCard[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void loadSavedPage(theme, null, controller.signal).then(page => {
      if (controller.signal.aborted) return;
      setItems(page.items);
      setCursor(page.next);
    }).catch(() => {
      if (!controller.signal.aborted) setError(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [attempt, theme]);

  const loadMore = async () => {
    setError(false);
    setLoading(true);
    try {
      const page = await loadSavedPage(theme, cursor);
      setItems(current => [...current, ...page.items]);
      setCursor(page.next);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <h2 className="text-2xl font-black">{presentation.myItemsLabel}</h2>
      {items.map(item => (
        <LeadCard key={item.id} lead={item} onSavedRemoved={id => setItems(current => current.filter(publication => publication.id !== id))} />
      ))}
      {error && <p role="alert" className="text-sm font-bold text-red-700">{errorMessage}</p>}
      {loading && <Loader2 className="mx-auto animate-spin text-accent" aria-label="Загрузка" />}
      {!items.length && !cursor && !loading && !error && (
        <div className="glass-panel space-y-4 p-10 text-center">
          <p className="text-sm font-bold text-zinc-600">{presentation.myItemsEmpty}</p>
          <Link href="/dashboard" className="neon-button inline-block w-full text-center">{theme === 'news' ? 'Перейти к новостям' : 'Перейти в ленту'}</Link>
        </div>
      )}
      {(cursor || error) && !loading && (
        <button type="button" className="neon-button w-full" onClick={() => {
          if (cursor) void loadMore();
          else {
            setError(false);
            setLoading(true);
            setAttempt(value => value + 1);
          }
        }}>{error ? 'Повторить' : 'Показать ещё'}</button>
      )}
    </div>
  );
}
