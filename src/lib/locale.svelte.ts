import { overwriteGetLocale, locales } from '$paraglide/runtime.js';
import { resolveLocale } from '$lib/utils/locale';

type SupportedLocale = (typeof locales)[number];

let currentLocale: SupportedLocale = $state('zh' as SupportedLocale);

overwriteGetLocale(() => currentLocale);

export function setLocale(language: string): void {
  const resolved = (language === 'auto' ? 'zh' : resolveLocale(language)) as SupportedLocale;
  currentLocale = resolved;
}
