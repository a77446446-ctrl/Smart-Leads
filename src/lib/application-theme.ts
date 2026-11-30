export const APPLICATION_THEME_SETTING_KEY = 'application_theme';

// Единый справочник для проверки на сервере и подсказок в административной панели.
export const APPLICATION_THEMES = [
  { id: 'news', name: 'Новости', categories: ['Спорт', 'Авто', 'Город'], example: 'Спорт', plus: 'футбол, хоккей, турнир', minus: 'ставки, букмекер' },
  { id: 'jobs', name: 'Работа', categories: ['Вакансии', 'Подработка', 'Удалённая работа'], example: 'Вакансии водителей', plus: 'требуется водитель, вакансия водителя', minus: 'ищу работу, резюме' },
  { id: 'orders', name: 'Заказы', categories: ['Ремонт', 'Перевозки', 'Строительство'], example: 'Ремонт квартир', plus: 'нужен мастер, ищу бригаду', minus: 'предлагаю услуги, выполню ремонт' },
  { id: 'property', name: 'Аренда и недвижимость', categories: ['Аренда квартир', 'Продажа жилья', 'Коммерческие помещения'], example: 'Продажа коммерческих помещений', plus: 'продам помещение, продажа офиса', minus: 'сниму, аренда' },
  { id: 'goods', name: 'Товары', categories: ['Электроника', 'Мебель', 'Одежда'], example: 'Мебель', plus: 'продам диван, продам шкаф', minus: 'куплю, ищу' },
  { id: 'commerce', name: 'Коммерция', categories: ['Опт', 'Оборудование', 'Готовый бизнес'], example: 'Оптовые предложения', plus: 'оптом, оптовая поставка', minus: 'розница, поштучно' },
  { id: 'services', name: 'Услуги', categories: ['Ремонт техники', 'Уборка', 'Обучение'], example: 'Уборка', plus: 'клининг, уборка квартир', minus: 'вакансия, требуется уборщица' },
  { id: 'events', name: 'События и отдых', categories: ['Концерты', 'Выставки', 'Экскурсии'], example: 'Концерты', plus: 'концерт, выступление', minus: 'отмена, отменён' },
  { id: 'free', name: 'Отдам даром', categories: ['Вещи', 'Мебель', 'Детские товары'], example: 'Мебель бесплатно', plus: 'отдам даром, отдам бесплатно', minus: 'продам, куплю' },
] as const;

export type ApplicationThemeId = typeof APPLICATION_THEMES[number]['id'];

export function isApplicationThemeId(value: unknown): value is ApplicationThemeId {
  return typeof value === 'string' && APPLICATION_THEMES.some(theme => theme.id === value);
}

export function parseApplicationTheme(input: unknown): ApplicationThemeId {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Выберите одну тему приложения.');
  const body = input as Record<string, unknown>;
  if (Object.keys(body).length !== 1 || !isApplicationThemeId(body.theme)) throw new Error('Выберите одну тему из списка.');
  return body.theme;
}

export type ThemePresentation = {
  feedTitle: string;
  searchPlaceholder: string;
  emptyTitle: string;
  refreshLabel: string;
  allCategoriesLabel: string;
  actionLabel: string;
  detailsLabel?: string;
  cardIntro: string;
  myItemsLabel: string;
  myItemsEmpty: string;
};

const THEME_PRESENTATIONS: Record<ApplicationThemeId, ThemePresentation> = {
  news: { feedTitle: 'Новости', searchPlaceholder: 'Поиск новостей…', emptyTitle: 'Новых публикаций пока нет', refreshLabel: 'Обновить новости', allCategoriesLabel: 'Все рубрики', actionLabel: 'Открыть новость', cardIntro: 'Новости из выбранных источников', myItemsLabel: 'Мои новости', myItemsEmpty: 'У вас пока нет сохранённых новостей.' },
  jobs: { feedTitle: 'Вакансии', searchPlaceholder: 'Поиск вакансий…', emptyTitle: 'Новых вакансий пока нет', refreshLabel: 'Обновить вакансии', allCategoriesLabel: 'Все направления', actionLabel: 'Забрать контакт работодателя', cardIntro: 'Работа и подработка', myItemsLabel: 'Мои контакты', myItemsEmpty: 'У вас пока нет сохранённых контактов работодателей.' },
  orders: { feedTitle: 'Заказы', searchPlaceholder: 'Поиск заказов…', emptyTitle: 'Новых заказов пока нет', refreshLabel: 'Обновить заказы', allCategoriesLabel: 'Все виды заказов', actionLabel: 'Забрать контакт заказчика', cardIntro: 'Заявки клиентов', myItemsLabel: 'Мои заказы', myItemsEmpty: 'У вас пока нет взятых заказов.' },
  property: { feedTitle: 'Недвижимость', searchPlaceholder: 'Поиск объектов…', emptyTitle: 'Новых объявлений пока нет', refreshLabel: 'Обновить объявления', allCategoriesLabel: 'Все объекты', actionLabel: 'Получить контакт по объекту', cardIntro: 'Аренда и недвижимость', myItemsLabel: 'Мои контакты', myItemsEmpty: 'У вас пока нет сохранённых контактов по недвижимости.' },
  goods: { feedTitle: 'Товары', searchPlaceholder: 'Поиск товаров…', emptyTitle: 'Новых предложений пока нет', refreshLabel: 'Обновить товары', allCategoriesLabel: 'Все товары', actionLabel: 'Связаться с продавцом', detailsLabel: 'Подробнее о товаре', cardIntro: 'Предложения товаров', myItemsLabel: 'Мои товары', myItemsEmpty: 'У вас пока нет сохранённых предложений товаров.' },
  commerce: { feedTitle: 'Коммерция', searchPlaceholder: 'Поиск предложений…', emptyTitle: 'Новых предложений пока нет', refreshLabel: 'Обновить предложения', allCategoriesLabel: 'Все направления', actionLabel: 'Получить деловой контакт', detailsLabel: 'Подробнее о предложении', cardIntro: 'Коммерческие предложения', myItemsLabel: 'Мои лиды', myItemsEmpty: 'У вас пока нет купленных лидов.' },
  services: { feedTitle: 'Услуги', searchPlaceholder: 'Поиск услуг…', emptyTitle: 'Новых предложений пока нет', refreshLabel: 'Обновить услуги', allCategoriesLabel: 'Все услуги', actionLabel: 'Связаться с исполнителем', cardIntro: 'Услуги специалистов', myItemsLabel: 'Мои заявки', myItemsEmpty: 'У вас пока нет сохранённых заявок на услуги.' },
  events: { feedTitle: 'События и отдых', searchPlaceholder: 'Поиск событий…', emptyTitle: 'Новых событий пока нет', refreshLabel: 'Обновить события', allCategoriesLabel: 'Все события', actionLabel: 'Подробнее о событии', cardIntro: 'События и отдых', myItemsLabel: 'Мои события', myItemsEmpty: 'У вас пока нет сохранённых событий.' },
  free: { feedTitle: 'Отдам даром', searchPlaceholder: 'Поиск вещей…', emptyTitle: 'Новых публикаций пока нет', refreshLabel: 'Обновить публикации', allCategoriesLabel: 'Все рубрики', actionLabel: 'Посмотреть объявление', cardIntro: 'Бесплатные предложения', myItemsLabel: 'Сохранённые', myItemsEmpty: 'У вас пока нет сохранённых объявлений.' },
};

export function themePresentation(theme: unknown): ThemePresentation {
  return isApplicationThemeId(theme) ? THEME_PRESENTATIONS[theme] : THEME_PRESENTATIONS.orders;
}

type SettingLookupClient = {
  setting?: {
    findUnique?: (args: { where: { key: string }; select?: { value: true } }) => Promise<{ value: string } | null>;
  };
};

export async function readActiveApplicationTheme(client: SettingLookupClient): Promise<ApplicationThemeId | null> {
  const findUnique = client?.setting?.findUnique;
  if (typeof findUnique !== 'function') return null;
  const row = await findUnique({ where: { key: APPLICATION_THEME_SETTING_KEY }, select: { value: true } });
  return isApplicationThemeId(row?.value) ? row.value : null;
}

export function buildCategorySlug(name: string, theme: ApplicationThemeId | null): string {
  const base = name
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '') || `cat-${Date.now()}`;
  return theme ? `${theme}-${base}`.slice(0, 90) : base.slice(0, 90);
}

const otherCategoryNames: Record<ApplicationThemeId, string> = {
  news: 'Разное',
  jobs: 'Другие вакансии',
  orders: 'Другие заказы',
  property: 'Другие объявления',
  goods: 'Другие товары',
  commerce: 'Другие предложения',
  services: 'Другие услуги',
  events: 'Другие события',
  free: 'Разное',
};

export function otherCategoryName(theme: ApplicationThemeId | null): string {
  return theme ? otherCategoryNames[theme] : 'Другое';
}

export function buildOtherCategorySlug(theme: ApplicationThemeId | null): string {
  return theme ? `other-${theme}` : 'other';
}
