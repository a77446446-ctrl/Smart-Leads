export const SECRET_MASK = '••••••••';
export const POSITION_API_SETTING_KEY = 'position_api_config';

export function isSecretSettingKey(key: string): boolean {
  return key === 'maks_ai_api_key' || key === 'maks_proxy_draft_encrypted' || key === POSITION_API_SETTING_KEY;
}
