const VACANCY = /(?:^|[^\p{L}])(?:требу(?:ется|ются)|нуж(?:ен|на|ны)|ищем|приглашаем|набираем|ваканси[яи])(?:$|[^\p{L}])/iu;
const RESUME = /(?:^|[^\p{L}])(?:ищу работу|ищем работу|ищет работу|бригада ищет|предлагаю услуги|предлагаем услуги|предоставляем услуги|оказываем услуги|выполним работы|выполняем работы)(?:$|[^\p{L}])/iu;
const PROMOTION = /(?:^|[^\p{L}])(?:казино|ставки на спорт|крипта|заработок в интернете|эскорт|интим)(?:$|[^\p{L}])/iu;

export function hasVacancyIntent(text: string): boolean {
  return VACANCY.test(text);
}

/** Учитываем действие, которое автор предлагает читателю. */
export function themedSpamReason(text: string, theme: string, stopWords: string): string | null {
  const normalized = text.toLowerCase().replace(/ё/g, 'е');
  const stop = stopWords.split(/[,;\n]/).map(word => word.trim().toLowerCase().replace(/ё/g, 'е'))
    .find(word => word && normalized.includes(word));
  if (stop) return 'Стоп-фраза администратора «' + stop.slice(0, 100) + '»';
  if (theme === 'news') return null;
  if (/^(?:закажите|купите|прода[её]м|предлагаем)\s+(?:платное\s+)?(?:размещение рекламы|рекламн(?:ое место|ый пост)|накрутку подписчиков)/imu.test(normalized)
    || /(?:купить рекламу|по вопросам размещения рекламы)\s*[:—–-]/iu.test(normalized)) return 'Предложение рекламного размещения или накрутки';
  if (theme === 'jobs' && /(?:внесите|переведите|оплатите)\s+(?:залог|депозит|доступ)\s+(?:до собеседования|за отклик|для отклика|к (?:базе )?вакансиям)/iu.test(normalized)) {
    return 'Запрошена оплата за доступ к вакансии или собеседованию';
  }
  return null;
}

/** Стоп-фразы администратора сохраняются; название профессии само по себе не спам. */
export function detectLeadSpam(text: string, customWords = ''): boolean {
  const lower = text.normalize('NFKC').toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');
  const custom = customWords.split(/[,;\n]+/).map((word) => word.trim().toLowerCase().replace(/ё/g, 'е')).filter((word) => word.length > 2);
  if (custom.some((word) => lower.includes(word))) return true;
  if (/(?:подписывайтесь|наш канал|размещение рекламы|накрутка|раскрутка|переходите.*в чат|переходи.*в чат|оставьте.*объявление|приглашаю.*в чат|вступай.*в чат)/iu.test(lower)) return true;
  if (PROMOTION.test(lower)) return true;
  if (hasVacancyIntent(lower)) return false;
  return RESUME.test(lower);
}
