export const PUBLICATION_ID_PATTERN = '[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const publicationPathPattern = new RegExp(`^/dashboard\\?lead=(${PUBLICATION_ID_PATTERN})(&listen=1)?$`, 'i');

export function publicationPath(id: string, listen = false): string {
  return `/dashboard?lead=${encodeURIComponent(id)}${listen ? '&listen=1' : ''}`;
}

/** Из параметров входа принимаем только ссылку на карточку ленты с известными полями. */
export function publicationLoginTarget(value: string | null | undefined): string | null {
  const match = value?.match(publicationPathPattern);
  return match ? publicationPath(match[1], Boolean(match[2])) : null;
}
