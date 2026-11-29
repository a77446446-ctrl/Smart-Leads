export const AI_ENABLED_KEY = 'maks_ai_enabled';
export const AI_PROVIDER_KEY = 'maks_ai_provider';
export const DEEPSEEK_MODEL = 'deepseek-flash';
export const DEEPSEEK_COMPLETIONS_URL = 'https://api.deepseek.com/chat/completions';

export const AI_PROVIDERS = [
  { id: 'deepseek', label: 'DeepSeek' },
  { id: 'position-api', label: 'PositionAPI' },
] as const;

export type AiProvider = typeof AI_PROVIDERS[number]['id'];

export function isAiProvider(value: unknown): value is AiProvider {
  return AI_PROVIDERS.some(provider => provider.id === value);
}
