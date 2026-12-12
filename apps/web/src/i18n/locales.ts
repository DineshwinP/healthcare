export const SUPPORTED_LOCALES = [
  'en',
  'te',
  'hi',
  'ta',
  'mr',
  'kn',
  'bn',
  'gu',
  'ml',
] as const;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

export const DEFAULT_LOCALE: SupportedLocale = 'en';

export const LOCALE_METADATA: Readonly<
  Record<
    SupportedLocale,
    {
      label: string;
      nativeLabel: string;
      speechLang: string;
    }
  >
> = {
  en: { label: 'English', nativeLabel: 'English', speechLang: 'en-IN' },
  te: { label: 'Telugu', nativeLabel: 'తెలుగు', speechLang: 'te-IN' },
  hi: { label: 'Hindi', nativeLabel: 'हिन्दी', speechLang: 'hi-IN' },
  ta: { label: 'Tamil', nativeLabel: 'தமிழ்', speechLang: 'ta-IN' },
  mr: { label: 'Marathi', nativeLabel: 'मराठी', speechLang: 'mr-IN' },
  kn: { label: 'Kannada', nativeLabel: 'ಕನ್ನಡ', speechLang: 'kn-IN' },
  bn: { label: 'Bengali', nativeLabel: 'বাংলা', speechLang: 'bn-IN' },
  gu: { label: 'Gujarati', nativeLabel: 'ગુજરાતી', speechLang: 'gu-IN' },
  ml: { label: 'Malayalam', nativeLabel: 'മലയാളം', speechLang: 'ml-IN' },
};

export function isSupportedLocale(value: string | undefined): value is SupportedLocale {
  return value !== undefined && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}
