const CONTACT_PATTERN = /(https?:\/\/[^\s]+|[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}|(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}(?:\/[^\s]*)?|@[a-zA-Z0-9_]+|(?:\+?7|8)[\s-]?\(?\d{3}\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}|\b\d{10}\b)/gi;

import { leadMapLabel } from './lead-map-link.ts';

export function redactContactInfo(value: string, preserveType: boolean = false): string {
  return value.replace(CONTACT_PATTERN, (match) => {
    // Проверяем домен карты, а не упоминание сервиса внутри чужой ссылки.
    if (leadMapLabel(match)) {
      return match;
    }
    
    if (!preserveType) return '[контакт скрыт]';
    
    if (match.match(/(https?:\/\/[^\s]+|[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\/[^\s]*|@[a-zA-Z0-9_]+)/)) return '[контакт скрыт:link]';
    if (match.match(/(?:\+?7|8)[\s-]?\(?\d{3}\)?[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}|\b\d{10}\b/)) return '[контакт скрыт:phone]';
    return '[контакт скрыт:link]';
  });
}

export function removeNewsContacts(value: string, sourceName?: string): string {
  const body = value.split(/^[ \t]*Контакты\s*\(ссылки\)\s*:/imu, 1)[0].split('\n')
    .map(line => line.replace(CONTACT_PATTERN, '')
      .replace(/\[(?:контакт скрыт(?::(?:phone|link|yandex))?|ссылка скрыта)\]|контакт скрыт/giu, '')
      .trimEnd())
    .filter(line => !/^\s*(?:(?:контакты?|телефон|ссылка|почта)\s*[:—-][\s,;:—-]*|[,;:—-]+)$/iu.test(line))
    .join('\n').trim();
  const lines = body.split('\n');
  const first = lines[0].trim();
  if (first && (first === sourceName?.trim() || first === lines[1]?.trim())) {
    const content = lines.findIndex(line => line.trim() && line.trim() !== first);
    if (content > 0) return lines.slice(content).join('\n');
  }
  return body;
}
export function extractContactInfo(value: string): string[] {
  const matches = value.match(CONTACT_PATTERN) || [];
  return Array.from(new Set(matches.map((match) => match.trim()).filter((match) => {
    if (!match) return false;
    const lower = match.toLowerCase();
    // Игнорируем ботов конкурентов как легитимный контакт
    if (lower.includes('bot') && (lower.startsWith('@') || lower.includes('t.me/'))) {
      return false;
    }
    return true;
  }))).slice(0, 20);
}

export function hasActionableLeadContact(value: string): boolean {
  return extractContactInfo(value).length > 0;
}
