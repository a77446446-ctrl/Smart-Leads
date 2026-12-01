import { cleanLeadText } from './lead-display.ts';
export { cleanLeadText };

const CONTACT_FOOTER = /^Контакты\s*\(ссылки\):/iu;
const EMOJI_PREFIX = /^(?:[\u2700-\u27BF]|[\uE000-\uF8FF]|\uD83C[\uDC00-\uDFFF]|\uD83D[\uDC00-\uDFFF]|[\u2011-\u26FF]|\uD83E[\uDD10-\uDDFF]|\s)*/;
const META_LINE = new RegExp(EMOJI_PREFIX.source + '(?:(?:сегодня|вчера|завтра)?\\s*(?:в\\s*)?(?:[01]?\\d|2[0-3]):[0-5]\\d|\\d{1,7}(?:[.,]\\d+)?[kкmм]?|комментари[а-я]*|просмотр[а-я]*|реакци[а-я]*|поделил[а-я]*|переслал[а-я]*|изменен[а-я]*)\\s*$', 'iu');
const VALUE_LABEL = /(?:оплат\p{L}*|зарплат\p{L}*|оклад|ставк\p{L}*|бюджет|сумм\p{L}*|телефон|контакт|адрес|дом|кв\.?|корпус|начало|окончание|смен\p{L}*|график|время)\s*[:—–-]?$/iu;
const PROMO_FOOTER = /^(?:подборка вакансий|больше вакансий|все вакансии|подписывайтесь|подпишись|подписывайся|переходи в|наш канал|telegram канал).*/iu;
const NEWS_LINK_PATTERN = /(?:https?:\/\/[^\s]+|(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s]*|@[a-z0-9_]+)/giu;
const PUBLICATION_TAIL_LINE = /^(?:открыть новость|читать далее|читать полностью|подробнее|источник\s*[:—-]?.*|подпис\p{L}*\s+на\s+.*)$/iu;

/** Удаляет хвост интерфейса, сохраняя числа и время внутри объявления. */
function cleanBlock(lines: string[]): string[] {
  const result = lines.filter((line) => !PROMO_FOOTER.test(line) && !/^[_\-\s=~*]{4,}$/.test(line));
  while (result.length && !result.at(-1)) result.pop();

  if (result.length === 0) return result;

  let end = result.length - 1;
  if (!META_LINE.test(result[end])) {
    return result;
  }

  let start = end;
  while (start > 0 && META_LINE.test(result[start - 1])) {
    start--;
  }

  let label = start - 1;
  while (label >= 0 && !result[label]) label--;
  // «Начало смены: / 09:15» и «Оплата: / 4500» — данные объявления, не счётчики.
  if (label >= 0 && VALUE_LABEL.test(result[label])) return result;

  result.splice(start, end - start + 1);
  while (result.length && !result.at(-1)) result.pop();
  return result;
}

/** Зафиксированная нормализация старых отпечатков. Не используется для отображения. */
function legacyIdentityText(value: string): string {
  const lines = String(value || '')
    .replace(/\r\n?/g, '\n')
    .replace(/🚇/g, 'М')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b\ufeff]/g, '')
    .split('\n')
    .map((line) => line.replace(/[\t\u00a0 ]+/g, ' ').trim());
  const output: string[] = [];
  let block: string[] = [];
  for (const line of lines) {
    if (CONTACT_FOOTER.test(line)) {
      output.push(...cleanBlock(block), line);
      block = [];
    } else {
      block.push(line);
    }
  }
  output.push(...cleanBlock(block));

  let result = output.join('\n');
  result = result.replace(/(?:^|\s)(?:[Мм]\.|[Мм]етро)\s+([А-ЯЁ][а-яёА-ЯЁ0-9\s-]+)/gu, ' Ⓜ️ $1').trim();

  return result.replace(/\n{3,}/g, '\n\n').trim();
}

/** Точное содержимое, без нечёткого сравнения профессий, адресов или телефонов. */
export function leadContentKey(lead: { rawText: string; phone?: string | null }): string {
  const text = legacyIdentityText(lead.rawText).normalize('NFC').replace(/\s+/g, ' ').trim();
  const phone = (lead.phone || '').replace(/[^\d+]/g, '');
  return JSON.stringify([text, phone]);
}

/** Общий ключ для записи и ленты: счётчики MAX не создают новое объявление. */
export function currentLeadContentKey(lead: { rawText: string; phone?: string | null }): string {
  const text = cleanLeadText(lead.rawText).normalize('NFC')
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, '')
    .replace(/\s+/g, ' ').trim();
  const phone = (lead.phone || '').replace(/[^\d+]/g, '');
  return JSON.stringify([text, phone]);
}

/** Канонический текст публикации без ссылок, регистра и хвостовых призывов каналов. */
export function canonicalPublicationText(rawText: string): string {
  return cleanLeadText(rawText)
    .split(/^[ \t]*Контакты\s*\(ссылки\)\s*:/imu, 1)[0]
    .replace(/\[(?:контакт скрыт(?::(?:phone|link|yandex))?|ссылка скрыта)\]|контакт\s+скрыт/giu, ' ')
    .replace(NEWS_LINK_PATTERN, ' ')
    .split('\n')
    .map((line) => line.replace(/[\u200b-\u200f\u2060\ufeff]/g, '').trim())
    .filter((line) => line && !PUBLICATION_TAIL_LINE.test(line))
    .join(' ')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** Сравнивает две публикации с учётом дополнений в конце (например UPD) и разных хвостов. */
export function areEquivalentPublications(firstRawText: string, secondRawText: string): boolean {
  const first = canonicalPublicationText(firstRawText);
  const second = canonicalPublicationText(secondRawText);
  return equivalentCanonicalTexts(first, second);
}

function equivalentCanonicalTexts(first: string, second: string): boolean {
  if (!first || !second) return false;
  if (first === second) return true;
  const [shorter, longer] = first.length <= second.length ? [first, second] : [second, first];
  if (shorter.length < 60) return false;
  if (longer.startsWith(shorter)) return true;
  let commonPrefix = 0;
  while (commonPrefix < shorter.length && shorter[commonPrefix] === longer[commonPrefix]) {
    commonPrefix++;
  }
  return commonPrefix >= Math.max(85, Math.floor(shorter.length * 0.65));
}

type UniqueLeadCandidate = {
  rawText: string;
  phone?: string | null;
  media?: { id: string }[];
  category?: { slug: string; name?: string };
  accessMode?: string;
  publicationTheme?: string | null;
  publishedAt?: string | Date | null;
  createdAt?: string | Date | null;
};

function leadTimestampMs(lead: UniqueLeadCandidate): number | null {
  const value = lead.publishedAt ?? lead.createdAt;
  if (!value) return null;
  const ms = value instanceof Date ? value.getTime() : Date.parse(String(value));
  return Number.isFinite(ms) ? ms : null;
}

function withinSamePublicationWindow(first: UniqueLeadCandidate, second: UniqueLeadCandidate): boolean {
  const firstMs = leadTimestampMs(first);
  const secondMs = leadTimestampMs(second);
  if (firstMs === null || secondMs === null) return firstMs === secondMs;
  return Math.abs(firstMs - secondMs) <= 18 * 3_600_000;
}

function hasSpecificCategory(lead: UniqueLeadCandidate): boolean {
  const category = lead.category;
  return Boolean(category && category.slug !== 'other' && category.slug !== `other-${lead.publicationTheme}`
    && !['Другое', 'Прочее', 'Other'].includes(category.name || ''));
}

function shouldReplacePublicCard(current: UniqueLeadCandidate, incoming: UniqueLeadCandidate, currentText: string, incomingText: string): boolean {
  const currentCategorized = hasSpecificCategory(current);
  const incomingCategorized = hasSpecificCategory(incoming);
  if (currentCategorized !== incomingCategorized) return incomingCategorized;

  const currentMedia = current.media?.length || 0;
  const incomingMedia = incoming.media?.length || 0;
  if (incomingMedia !== currentMedia) return incomingMedia > currentMedia;
  return incomingText.length > currentText.length;
}

const NEWS_ASIDE_BEFORE_ATTRIBUTION = /\s+[—–-]\s+(?:в частности|например|в том числе),?\s+[^.!?;]{10,240}?,\s+(?=(?:заявил[аи]?|сообщил[аи]?|отметил[аи]?|сказал[аи]?|уточнил[аи]?|добавил[аи]?|подчеркнул[аи]?)\s)/u;

function newsTextWithoutAside(lead: UniqueLeadCandidate, canonical: string): string | null {
  if (lead.publicationTheme !== 'news') return null;
  const simplified = canonical.replace(NEWS_ASIDE_BEFORE_ATTRIBUTION, ', ');
  return simplified === canonical ? null : simplified;
}

/** В ленте сводим версии цитаты с редакционной вставкой, если остальной текст совпадает. */
function sameNewsWithAside(first: string, firstWithoutAside: string | null, second: string, secondWithoutAside: string | null): boolean {
  if (Boolean(firstWithoutAside) === Boolean(secondWithoutAside)) return false;
  const firstText = (firstWithoutAside ?? first).replace(/[.!?…]+$/u, '');
  const secondText = (secondWithoutAside ?? second).replace(/[.!?…]+$/u, '');
  const [shorter, longer] = firstText.length <= secondText.length ? [firstText, secondText] : [secondText, firstText];
  if (shorter.length < 90 || !longer.startsWith(shorter)) return false;
  const tail = longer.slice(shorter.length);
  return !tail || /^(?:[.!?])?(?:\s|$)/u.test(tail);
}

/** Старые записи остаются в БД вместе с покупками; в списке показываем одну копию. */
export function uniqueLeadCards<T extends UniqueLeadCandidate>(leads: T[], publicationText: (lead: T) => string = lead => lead.rawText): T[] {
  const positions = new Map<string, number>();
  const publicEntries: { index: number; lead: T; canonical: string; withoutAside: string | null }[] = [];
  const visible: T[] = [];
  for (const lead of leads) {
    if (lead.accessMode === 'PUBLIC') {
      const canonical = canonicalPublicationText(publicationText(lead)).replace(/[.!?…]+$/u, '');
      const withoutAside = newsTextWithoutAside(lead, canonical);
      const match = publicEntries.find(({ lead: existing, canonical: previous, withoutAside: previousWithoutAside }) =>
        lead.publicationTheme === existing.publicationTheme && withinSamePublicationWindow(lead, existing)
        && (equivalentCanonicalTexts(canonical, previous)
          || (lead.publicationTheme === 'news' && existing.publicationTheme === 'news'
            && sameNewsWithAside(canonical, withoutAside, previous, previousWithoutAside))),
      );
      if (!match) {
        const index = visible.length;
        visible.push(lead);
        publicEntries.push({ index, lead, canonical, withoutAside });
      } else {
        const replace = shouldReplacePublicCard(match.lead, lead, match.canonical, canonical);
        const preferred = replace ? lead : match.lead;
        const copy = replace ? match.lead : lead;
        const merged = !preferred.media?.length && copy.media?.length ? { ...preferred, media: copy.media } : preferred;
        visible[match.index] = match.lead = merged;
        if (replace) {
          match.canonical = canonical;
          match.withoutAside = withoutAside;
        }
      }
      continue;
    }
    if (!cleanLeadText(lead.rawText)) { visible.push(lead); continue; }
    // Старая неверная дата или повторная публикация из другого чата не должна
    // занимать несколько карточек с одинаковым содержимым в текущей ленте.
    const key = currentLeadContentKey(lead);
    const previous = positions.get(key);
    if (previous === undefined) {
      positions.set(key, visible.length);
      visible.push(lead);
    } else {
      const current = visible[previous];
      const categorized = hasSpecificCategory(lead);
      if (categorized !== hasSpecificCategory(current) ? categorized : (lead.media?.length || 0) > (current.media?.length || 0)) {
        visible[previous] = lead;
      }
    }
  }
  return visible;
}
