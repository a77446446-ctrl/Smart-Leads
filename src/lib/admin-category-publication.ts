export type MaxPublication = {
  showcaseEnabled: boolean;
  showcaseChatId: string | null;
  showcaseKind: 'PUBLIC' | 'PRIVATE';
};

export type AdminCategoryWithPublication = MaxPublication & { id: string; name: string };

export function maxPublicationOf(category: MaxPublication): MaxPublication {
  return {
    showcaseEnabled: category.showcaseEnabled,
    showcaseChatId: category.showcaseChatId || null,
    showcaseKind: category.showcaseKind,
  };
}

export function sameMaxPublication(left: MaxPublication, right: MaxPublication): boolean {
  return left.showcaseEnabled === right.showcaseEnabled
    && left.showcaseChatId === right.showcaseChatId
    && left.showcaseKind === right.showcaseKind;
}

const categoryUrl = '/api/admin/category';

export async function readAdminCategories<T extends AdminCategoryWithPublication>(signal?: AbortSignal): Promise<T[]> {
  const response = await fetch(categoryUrl, { cache: 'no-store', signal });
  const data = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(data)) throw new Error(data?.error || 'Не удалось загрузить категории');
  return data;
}

export async function saveAdminCategory<T extends AdminCategoryWithPublication>(data: object): Promise<T> {
  const response = await fetch(categoryUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || 'Не удалось сохранить категорию');
  return result;
}

export async function updateAdminCategory<T extends AdminCategoryWithPublication>(
  id: string,
  changes: (current: T) => Partial<T> | null,
): Promise<T> {
  const update = async () => {
    const current = (await readAdminCategories<T>()).find(category => category.id === id);
    if (!current) throw new Error('Категория недоступна в текущей теме. Обновите список.');
    const patch = changes(current);
    return patch ? saveAdminCategory<T>({ ...current, ...patch }) : current;
  };

  // Две вкладки одного браузера читают актуальную категорию перед записью по очереди.
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(`smart-leads:category:${id}`, update) : update();
}

export async function saveMaxPublication(category: AdminCategoryWithPublication, draft: MaxPublication) {
  const saved = maxPublicationOf(category);
  let conflict = false;
  const updated = await updateAdminCategory(category.id, current => {
    const publication = maxPublicationOf(current);
    if (sameMaxPublication(publication, draft)) return null;
    if (!sameMaxPublication(publication, saved)) {
      conflict = true;
      return null;
    }
    return draft;
  });
  return { updated, conflict };
}
