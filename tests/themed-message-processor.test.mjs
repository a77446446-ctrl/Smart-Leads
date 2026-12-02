import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './helpers/load-ts.mjs';
import * as identity from '../src/lib/lead-identity.ts';
import * as contacts from '../src/lib/redact-contact.ts';
import * as dates from '../src/lib/lead-date.ts';
import * as sourceLinks from '../src/lib/lead-source-link.ts';
import * as engagement from '../src/lib/lead-engagement.ts';
import * as display from '../src/lib/lead-display.ts';
import * as leadContent from '../src/lib/lead-content.ts';
import * as titles from '../src/lib/lead-title.ts';

const rules = [
  { id: 'sport', slug: 'sport', name: 'Спорт', active: true, plusKeywords: 'футбол, турнир', minusKeywords: 'ставки', leadPrice: 100 },
  { id: 'auto', slug: 'auto', name: 'Авто', active: true, plusKeywords: 'автомобиль', minusKeywords: '', leadPrice: 200 },
];
async function harness({ theme = 'news', categories = rules, aiFails = false, settingFails = false, writeFails = false, race = false, photoFails = false, videoFails = false, seen = false, analyzer, existing = [] } = {}) {
  const saved = [...existing];
  const fallbackCategories = new Map();
  const attachments = [];
  const videoAttachments = [];
  const discarded = [];
  const delivered = [];
  const logs = [];
  let analysisCount = 0;
  const insert = async ({ data }) => {
    if (race) throw { code: 'P2002' };
    if (writeFails) throw new Error('Ошибка базы');
    const row = { id: `lead-${saved.length}`, ...data }; saved.push(row); return row;
  };
  const prisma = {
    parserSeenMessage: { findUnique: async () => seen ? { fingerprint: 'seen' } : null },
    setting: { findUnique: async () => { if (settingFails) throw new Error('Ошибка настроек'); return theme === null ? null : { value: theme }; } },
    category: { findMany: async () => categories.filter(c => c.active), upsert: async ({ where, create }) => {
      const row = categories.find(c => c.slug === 'other') ?? fallbackCategories.get(where.slug) ?? { id: 'other', ...create };
      fallbackCategories.set(where.slug, row);
      return row;
    } },
    lead: {
      findFirst: async ({ where }) => {
        const row = saved.find(row => row.accessMode === where.accessMode && (!where.publicationTheme || row.publicationTheme === where.publicationTheme)
          && where.OR.some(condition => Object.entries(condition).every(([key, value]) => row[key] === value)));
        return row ? { ...row, category: categories.find(rule => rule.id === row.categoryId) ?? {} } : null;
      },
      findMany: async ({ where }) => {
        if (Array.isArray(where?.OR) && where.OR.some((clause) => Object.hasOwn(clause, 'publishedAt') && clause.publishedAt === null)) {
          throw new Error('PrismaClientValidationError: publishedAt не может быть null');
        }
        return saved
          .filter(row => row.accessMode === where.accessMode && (!where.publicationTheme || row.publicationTheme === where.publicationTheme) && !row.deletedAt)
          .map(row => ({ ...row, category: categories.find(rule => rule.id === row.categoryId) ?? {} }));
      },
      create: insert,
      update: async ({ where, data }) => { const row = saved.find(item => item.id === where.id); Object.assign(row, data); return row; },
    },
  };
  const processor = loadTs('src/services/themed-message-processor.ts', {
    '@/lib/lead-engagement': engagement,
    '@/lib/lead-content': leadContent,
    '@/lib/lead-display': display,
    '@/lib/lead-media': loadTs('src/lib/lead-media.ts', {}),
    './lead-media': { attachLeadPhotos: async (id, message) => { if (photoFails) throw new Error('Нет места'); attachments.push({ id, photos: message.photos }); }, attachLeadVideos: async (id, message) => { if (videoFails) throw new Error('Нет места'); videoAttachments.push({ id, videos: message.videos }); }, discardStagedPhotos: async message => discarded.push(message) },
    '@/lib/prisma': { prisma }, '@/lib/application-theme': loadTs('src/lib/application-theme.ts', {}),
    '@/lib/lead-category': loadTs('src/lib/lead-category.ts', {}),
    '@/lib/parser-message-policy': loadTs('src/lib/parser-message-policy.ts', {}),
    '@/lib/lead-identity': identity,
    '@/lib/redact-contact': contacts,
    '@/lib/lead-title': titles,
    '@/lib/lead-date': dates,
    '@/lib/lead-source-link': sourceLinks,
    '@/lib/publication-policy': loadTs('src/lib/publication-policy.ts', {}),
    '@/lib/parser-accounts': { safeParserError: String },
    './ai': { aiService: { processLead: async () => { analysisCount++; if (aiFails) throw new Error('Анализ недоступен'); return { city: 'Ростов-на-Дону', category: 'auto', isSpam: false, score: 80 }; } } },
    './bot-outbox': { createLeadWithDeliveries: async data => { delivered.push(data); return insert({ data }); } },
  });
  const legacy = async () => 'legacy';
  const run = await processor.selectMessageProcessor(legacy, analyzer);
  return {
    run: (text, all = false, id = '1', photos = [], photoError, photoReport, chatUrl = 'https://max.ru/source') =>
      run({ ...(typeof text === 'object' ? text : { text }), id, photos, photoError, photoReport }, chatUrl, 'Источник', all, logs),
    selected: run, legacy, saved, fallbackCategories, delivered, logs, attachments, videoAttachments, discarded, analysisCount: () => analysisCount,
  };
}

test('без темы используется тот же старый обработчик; ошибки настройки не включают другой режим', async () => {
  const h = await harness({ theme: null });
  assert.equal(h.selected, h.legacy);
  await assert.rejects(harness({ theme: 'broken' }), /Неизвестная тема/);
  await assert.rejects(harness({ settingFails: true }), /Ошибка настроек/);
});

test('новость без контакта проходит строгую рубрику, а категория ИИ не заменяет совпадение слов', async () => {
  const h = await harness();
  assert.equal(await h.run('Сегодня футбольный турнир'), true);
  assert.equal(h.saved[0].categoryId, 'sport');
  assert.equal(h.saved[0].accessMode, 'PUBLIC');
  assert.equal(h.saved[0].publicationTheme, 'news');
  assert.equal(h.saved[0].price, 0);
  assert.equal(h.saved[0].allowContactless, true);
  assert.equal(h.delivered.length, 0);
  assert.equal(h.saved[0].rawText, 'Сегодня футбольный турнир');
});

test('целевые отклоняют минус, отсутствие плюса и выключенные рубрики до анализа', async () => {
  for (const options of [{}, { categories: [] }, { categories: rules.map(c => ({ ...c, active: false })) }]) {
    const h = await harness(options);
    assert.equal(await h.run('Ставки на футбол'), false);
    assert.equal(await h.run('Погода на завтра'), false);
    assert.equal(h.saved.length, 0);
    assert.equal(h.analysisCount(), 0);
  }
});

test('режим «Всё» сохраняет пользовательский пост даже при вердикте ИИ о спаме во всех темах', async () => {
  const { APPLICATION_THEMES } = await import('../src/lib/application-theme.ts');
  const analyzer = { enabled: true, processLead: async () => ({
    analyzedByAi: true, category: 'other', categoryMatched: false, isSpam: true, score: 0,
  }) };
  for (const { id: theme } of APPLICATION_THEMES) {
    const app = await harness({ theme, analyzer });
    const text = 'Платное размещение рекламы в канале';
    assert.equal(await app.run(text, true), true, theme);
    assert.equal(await app.run(text, true), false, theme);
    assert.equal(app.saved.length, 1, theme);
    assert.equal(app.saved[0].rawText, text, theme);
    assert.equal(app.saved[0].status, 'NEW', theme);
  }
});

test('предупреждение СМИ о фишинге проходит как целевая новость при совпадении рубрики', async () => {
  const text = 'МВД предупредило о фишинге. Мошенники рассылают ссылки на поддельные страницы.';
  const categories = [{ id: 'crime', slug: 'crime', name: 'Криминал', active: true, plusKeywords: 'фишинг' }];
  for (const enabled of [false, true]) {
    const analyzer = { enabled, processLead: async () => ({
      analyzedByAi: enabled, category: 'crime', categoryMatched: true, isSpam: false, score: 90,
    }) };
    const app = await harness({ theme: 'news', categories, analyzer });
    assert.equal(await app.run(text), true);
    assert.equal(app.saved[0].categoryId, 'crime');
    assert.equal(app.saved[0].status, 'NEW');
  }
});

test('активный ИИ назначает категорию без ключевого слова, а Всё сохраняет сообщение с низкой оценкой', async () => {
  const analyzer = { enabled: true, processLead: async text => ({
    analyzedByAi: true, category: 'auto', categoryMatched: true, city: 'Ковров', isSpam: false, score: text.includes('Реклама') ? 5 : 90,
  }) };
  const h = await harness({ analyzer });
  assert.equal(await h.run('В Коврове обновили дорожное законодательство', false, 'relevant'), true);
  assert.equal(await h.run('Реклама дилера', false, 'target'), false);
  assert.equal(await h.run('Реклама дилера', true, 'all'), true);
  assert.deepEqual(h.saved.map(row => row.categoryId), ['auto', 'auto']);
  assert.equal(h.saved[0].city, 'Ковров');
});

test('режим «Всё» сохраняет выбранную ИИ категорию во всех темах и пропускает повтор из другого канала', async () => {
  const cases = [
    ['news', 'Спорт', 'Сборная вышла в финал чемпионата'],
    ['jobs', 'Вакансии', 'Ищем специалиста на полную ставку'],
    ['orders', 'Ремонт', 'Нужен мастер покрасить стены'],
    ['property', 'Аренда квартир', 'Сдаю квартиру рядом с метро'],
    ['goods', 'Электроника', 'Продам цифровой фотоаппарат'],
    ['commerce', 'Опт', 'Поставим большую партию упаковки'],
    ['services', 'Обучение', 'Ищу преподавателя английского'],
    ['events', 'Концерты', 'В субботу выступит симфонический оркестр'],
    ['free', 'Вещи', 'Отдаю зимнюю одежду бесплатно'],
  ];
  for (const [theme, name, text] of cases) {
    const category = { id: `${theme}-category`, slug: `${theme}-category`, name, active: true };
    const h = await harness({
      theme, categories: [category],
      analyzer: { enabled: true, processLead: async () => ({
        analyzedByAi: true, category: category.slug, categoryMatched: true, isSpam: false, score: 90,
      }) },
    });
    assert.equal(await h.run(text, true), true, theme);
    assert.equal(await h.run(text, true, '2', [], undefined, undefined, 'https://max.ru/another'), false, theme);
    assert.deepEqual(h.saved.map(row => row.categoryId), [category.id], theme);
  }
});

test('целевой повторный разбор создаёт тематическую новость с медиа и счётчиками рядом со старым контактным лидом', async () => {
  const text = 'Источник\nИсточник\nСегодня футбольный турнир\nКонтакты (ссылки): https://max.ru/channel';
  const h = await harness({
    categories: rules.map(rule => ({ ...rule, capturePhotos: true })),
    existing: [{ id: 'legacy', rawText: text, sourceChat: 'https://max.ru/source', accessMode: 'CONTACT' }],
  });
  const message = { text, engagement: { body: text, views: '1,2K', time: '12:30', reactions: [{ count: '5', emoji: '👍' }] } };
  assert.equal(await h.run(message, false, '1', [{ key: 'photo', mimeType: 'image/jpeg' }]), true);
  assert.equal(h.saved[0].accessMode, 'CONTACT');
  assert.equal(h.saved[1].accessMode, 'PUBLIC');
  assert.equal(h.saved[1].title, 'Сегодня футбольный турнир');
  assert.equal(h.saved[1].sourceEngagement.body, 'Сегодня футбольный турнир');
  assert.equal(h.saved[1].sourceEngagement.views, '1,2K');
  assert.equal(h.saved[1].sourceEngagement.reactions[0].emoji, '👍');
  assert.equal(h.attachments[0].id, h.saved[1].id);
  assert.equal(await h.run({ text, engagement: { body: text } }), false);
  assert.equal(h.saved[1].sourceEngagement.views, '1,2K');
  assert.equal(h.saved[1].sourceEngagement.reactions[0].emoji, '👍');
  assert.equal(h.saved.length, 2);
});

test('новости без совпадений используют одну рубрику «Разное» даже при ошибке анализа', async () => {
  const h = await harness({ aiFails: true });
  assert.equal(await h.run('Погода на завтра', true), true);
  assert.equal(h.saved[0].categoryId, 'other');
  assert.equal(h.saved[0].city, 'Не указан');
  assert.equal(h.saved[0].price, 0);
  assert.equal(await h.run('Сообщение удалено', true, '2'), false);
  assert.equal(await h.run('Открылась городская библиотека', true, '3'), true);
  assert.equal(h.saved[1].categoryId, h.saved[0].categoryId);
  assert.equal(h.fallbackCategories.size, 1);
  assert.equal(h.fallbackCategories.get('other-news').name, 'Разное');
});

test('сбой всех проверок пропускает целевой пост и сохраняет публикацию в режиме «Всё»', async () => {
  for (const theme of ['news', 'events', 'free']) {
    const h = await harness({ theme, aiFails: true });
    assert.equal(await h.run('Футбол'), false);
    assert.equal(await h.run('Футбол', true), true);
    assert.equal(h.saved[0].accessMode, 'PUBLIC');
  }
});

test('повторный сбор и гонка уникального индекса не создают дубль; ошибка записи не считается успехом', async () => {
  const h = await harness();
  assert.equal(await h.run('Футбольный турнир'), true);
  assert.equal(await h.run('Футбольный турнир'), false);
  assert.equal(await h.run('Футбольный турнир', true, '2'), false);
  assert.equal(h.saved.length, 1);
  assert.equal(await (await harness({ race: true })).run('Футбол'), false);
  const failed = await harness({ writeFails: true });
  assert.equal(await failed.run('Футбол'), false);
  assert.equal(failed.logs.at(-1).type, 'error');
});

test('платные темы сохраняют контактный доступ и прежнюю очередь доставки', async () => {
  const h = await harness({ theme: 'orders' });
  assert.equal(await h.run('Требуется организатор футбольного турнира'), false);
  assert.equal(await h.run('Требуется организатор футбольного турнира +79991234567', false, '2'), true);
  assert.equal(h.saved[0].accessMode, 'CONTACT');
  assert.equal(h.saved[0].price, 100);
  assert.equal(h.delivered.length, 1);
  const all = await harness({ theme: 'orders', aiFails: true });
  assert.equal(await all.run('Публикация без контакта', true), true);
  assert.equal(all.saved[0].accessMode, 'CONTACT');
});

test('фотографии следуют настройке категории; срок бесплатной публикации не затрагивает платные лиды', async () => {
  const h = await harness({ categories: rules.map(rule => ({ ...rule, capturePhotos: rule.id === 'auto', ttlMinutes: 180 })) });
  const photos = [{ key: 'photo', mimeType: 'image/jpeg' }];
  const before = Date.now();
  assert.equal(await h.run('Автомобиль на выставке', false, '1', photos), true);
  assert.equal(await h.run('Футбольный турнир', false, '2', photos), true);
  assert.equal(h.attachments.length, 1);
  assert.deepEqual(h.attachments[0].photos, photos);
  assert.ok(h.saved[0].expiresAt.getTime() >= before + 180 * 60_000);
  assert.equal(h.discarded.length, 2);
  const paid = await harness({ theme: 'orders' });
  await paid.run('Футбол контакт +79991234567');
  assert.equal(paid.saved[0].expiresAt, null);
});

test('видео следует отдельному флажку категории, дополняет повтор и не блокирует текст при ошибке', async () => {
  const categories = rules.map(rule => ({ ...rule, capturePhotos: false, captureVideos: rule.id === 'sport' }));
  const videos = [{ key: 'video', mimeType: 'video/mp4' }];
  const h = await harness({ categories });
  assert.equal(await h.run({ text: 'Футбол', videos }), true);
  assert.equal(await h.run({ text: 'Автомобиль', videos }, false, '2'), true);
  assert.equal(h.videoAttachments.length, 1);
  assert.deepEqual(h.videoAttachments[0].videos, videos);
  assert.equal(await h.run({ text: 'Футбол', videos }), false);
  assert.equal(h.videoAttachments.length, 2);
  const failed = await harness({ categories, videoFails: true });
  assert.equal(await failed.run({ text: 'Футбол', videos }), true);
  assert.equal(failed.saved.length, 1);
  assert.ok(failed.logs.some(entry => entry.msg.includes('видео пока недоступно')));
});

test('повторный разбор дополняет существующую новость фотографией из категории Другое', async () => {
  const other = { id: 'other', slug: 'other', name: 'Другое', active: true, plusKeywords: '', minusKeywords: '', leadPrice: 0, capturePhotos: true };
  const h = await harness({ categories: [...rules, other] });
  assert.equal(await h.run('Внимание родителям!', true), true);
  assert.equal(h.saved[0].categoryId, 'other');
  const photos = [{ key: 'photo', mimeType: 'image/jpeg' }];
  assert.equal(await h.run('Внимание родителям!', true, '1', photos), false);
  assert.equal(h.saved.length, 1);
  assert.deepEqual(h.attachments.at(-1), { id: h.saved[0].id, photos });
});

test('сбой фотографии сохраняет текст, отклонение убирает временные файлы, удалённая новость не воскресает', async () => {
  const h = await harness({ categories: rules.map(rule => ({ ...rule, capturePhotos: true })), photoFails: true });
  assert.equal(await h.run('Футбол'), true);
  assert.equal(h.saved.length, 1);
  assert.match(h.logs.at(-1).msg, /Текст сохранён/);
  assert.equal(await h.run('Нет совпадения', false, '2'), false);
  assert.equal(h.discarded.length, 2);
  const old = await harness({ seen: true });
  assert.equal(await old.run('Футбол'), false);
  assert.equal(old.saved.length, 0);
  assert.equal(old.discarded.length, 1);
});

test('повторное сообщение сохраняет диагностику отсутствующих фотографий в журнале', async () => {
  const h = await harness({ categories: rules.map(rule => ({ ...rule, capturePhotos: true })) });
  assert.equal(await h.run('Футбол'), true);
  const error = 'Не найден контейнер сообщения MAX для сбора фотографий';
  assert.equal(await h.run('Футбол', false, '1', [], error), false);
  assert.equal(h.saved.length, 1);
  assert.equal(h.logs.at(-1).msg, error);
  assert.equal(h.logs.at(-1).type, 'error');
});

test('отчёт фотографий виден при выключенном сборе, нулевом результате и повторном сообщении', async () => {
  for (const enabled of [false, true]) {
    const h = await harness();
    await h.run('Футбол');
    const report = { enabled, messages: 30, found: 0, saved: 0, errors: 0 };
    assert.equal(await h.run('Футбол', false, '1', [], undefined, report), false);
    assert.match(h.logs.at(-1).msg, enabled ? /сбор включён/ : /сбор выключен/);
    assert.match(h.logs.at(-1).msg, /найдено фото: 0; временных файлов: 0/);
    assert.equal(h.saved.length, 1);
  }
});


test('Всё сохраняет исходную дату, повтор обновляет ту же новость, следующий пост с тем же текстом остаётся отдельным', async () => {
  const h = await harness({ categories: [...rules, { id: 'other', slug: 'other', active: true, capturePhotos: true }] });
  const text = 'Новость с фотографией';
  const publication = publishedAt => ({ text, engagement: { body: text, publishedAt, reactions: [{ count: '3', emoji: '👍' }] } });
  const first = publication('2026-09-25T08:00:00.000Z');
  assert.equal(await h.run(first, true, undefined), true);
  assert.equal(h.saved[0].publishedAt.toISOString(), first.engagement.publishedAt);
  const photos = [{ key: 'photo', mimeType: 'image/jpeg' }];
  assert.equal(await h.run(first, true, undefined, photos), false);
  assert.equal(h.saved.length, 1);
  assert.deepEqual(h.attachments.at(-1).photos, photos);
  assert.equal(await h.run(publication('2026-09-26T08:00:00.000Z'), true, ''), true);
  assert.equal(h.saved.length, 2);
});

test('одна новость из разных каналов и её дополнение UPD не создают дубликаты', async () => {
  const h = await harness({ categories: [...rules, { id: 'other', slug: 'other', active: true }] });
  const baseBody = 'Испанский премьер Санчес уходит с поста генсека Социалистической партии страны.\nПо итогам досрочных парламентских выборов его партия проиграла оппозиции.';
  const publishedAt = '2026-11-30T10:40:00.000Z';

  assert.equal(await h.run({ text: `${baseBody}\nоткрыть новость`, engagement: { body: baseBody, publishedAt } }, true, '', [], undefined, undefined, 'https://max.ru/channel-1'), true);
  assert.equal(await h.run({ text: `${baseBody}\nОткрыть новость`, engagement: { body: baseBody, publishedAt } }, true, '', [], undefined, undefined, 'https://max.ru/channel-2'), false);
  assert.equal(h.saved.length, 1);

  const edited = `${baseBody}\nUPD: Санчес отказался от депутатского мандата.`;
  assert.equal(await h.run({ text: edited, engagement: { body: edited, publishedAt } }, true, '', [], undefined, undefined, 'https://max.ru/channel-1'), false);
  assert.equal(h.saved.length, 1);
  assert.match(h.saved[0].rawText, /UPD: Санчес отказался/);

  assert.equal(await h.run({ text: edited, engagement: { body: edited, publishedAt } }, true, '', [], undefined, undefined, 'https://max.ru/channel-2'), false);
  assert.equal(h.saved.length, 1);
});

test('новостные рубрики различают дипломатию, решение суда и премьеру шоу', async () => {
  const cases = [
    ['Путин поговорил по телефону с Пашиняном', 'politics'],
    ['Суд снял арест с имущества блогера Лерчек', 'law'],
    ['Лерчек представила новое шоу', 'culture'],
  ];
  const categories = [
    { id: 'politics', slug: 'politics', plusKeywords: 'президент', active: true },
    { id: 'law', slug: 'law', plusKeywords: 'суд', active: true },
    { id: 'culture', slug: 'culture', plusKeywords: 'блогер, новое шоу', active: true },
  ];
  const calls = [];
  const analyzer = { enabled: true, processLead: async (...args) => {
    calls.push(args);
    const [text] = args;
    return { analyzedByAi: true, category: cases.find(([title]) => title === text)[1], categoryMatched: true, score: 90 };
  } };
  const h = await harness({ categories, analyzer });
  for (const [title, expected] of cases) {
    assert.equal(await h.run(title, true, expected), true);
    assert.equal(h.saved.at(-1).categoryId, expected);
  }
  assert.deepEqual(calls, cases.map(([title]) => [title, true]));
});

test('без ИИ равный результат у двух рубрик даёт резерв во «Всё» и пропуск в «Целевых»', async () => {
  const categories = ['a', 'b'].map(id => ({ id, slug: id, active: true, plusKeywords: 'форум' }));
  const h = await harness({ categories });
  assert.equal(await h.run('Городской форум', false), false);
  assert.equal(await h.run('Городской форум', true), true);
  assert.equal(h.saved[0].categoryId, 'other');
});

test('при сбое модели целевой отбор допускает только уверенную фразу после локальных проверок', async () => {
  const analyzer = { enabled: true, processLead: async () => ({ score: 80, isSpam: false }) };
  const categories = [{ id: 'festival', slug: 'festival', plusKeywords: 'городской фестиваль, концерт', active: true }];
  const h = await harness({ categories, analyzer });
  assert.equal(await h.run('Концерт состоится завтра', false, 'weak'), false);
  assert.equal(await h.run('Городской фестиваль состоится завтра', false, 'strong'), true);
  assert.equal(h.saved[0].categoryId, 'festival');
});

test('во всех девяти темах «Всё» и «Целевые» работают с включённым и выключенным ИИ', async () => {
  const { APPLICATION_THEMES } = await import('../src/lib/application-theme.ts');
  for (const { id: theme } of APPLICATION_THEMES) {
    const categories = [{ id: 'rubric', slug: 'rubric', active: true, plusKeywords: 'выставка' }];
    for (const enabled of [false, true]) {
      const analyzer = { enabled, processLead: async () => ({
        analyzedByAi: enabled, category: 'rubric', categoryMatched: true, isSpam: false, score: 90,
      }) };
      const h = await harness({ theme, categories, analyzer });
      const contact = ' +79991234567';
      assert.equal(await h.run('Открылась выставка в центре города' + contact, false, 'local'), true, theme);
      assert.equal(await h.run('Приглашаем на экспозицию' + contact, false, 'semantic'), enabled, theme);
      assert.equal(await h.run('Открывается экспозиция завтра' + contact, true, 'all'), true, theme);
      assert.equal(h.saved.at(-1).categoryId, enabled ? 'rubric' : 'other', theme);
    }
  }
});
