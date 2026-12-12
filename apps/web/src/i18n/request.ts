import { cookies, headers } from 'next/headers';
import type { AbstractIntlMessages } from 'next-intl';
import { getRequestConfig } from 'next-intl/server';
import { DEFAULT_LOCALE, isSupportedLocale, type SupportedLocale } from './locales';

async function loadMessages(locale: SupportedLocale): Promise<AbstractIntlMessages> {
  switch (locale) {
    case 'te':
      return (await import('../../messages/te.json')).default;
    case 'hi':
      return (await import('../../messages/hi.json')).default;
    case 'ta':
      return (await import('../../messages/ta.json')).default;
    case 'mr':
      return (await import('../../messages/mr.json')).default;
    case 'kn':
      return (await import('../../messages/kn.json')).default;
    case 'bn':
      return (await import('../../messages/bn.json')).default;
    case 'gu':
      return (await import('../../messages/gu.json')).default;
    case 'ml':
      return (await import('../../messages/ml.json')).default;
    case 'en':
    default:
      return (await import('../../messages/en.json')).default;
  }
}

export default getRequestConfig(async () => {
  const cookieStore = await cookies();
  const headerStore = await headers();

  const cookieLocale = cookieStore.get('NEXT_LOCALE')?.value;
  let locale: SupportedLocale = DEFAULT_LOCALE;

  if (isSupportedLocale(cookieLocale)) {
    locale = cookieLocale;
  } else {
    const acceptLang = headerStore.get('accept-language');
    const candidate = acceptLang?.split(',')[0]?.split('-')[0]?.trim();
    if (isSupportedLocale(candidate)) {
      locale = candidate;
    }
  }

  return {
    locale,
    messages: await loadMessages(locale),
  };
});
