import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';
import { DEFAULT_LOCALE, isSupportedLocale } from '@/i18n/locales';
import { AppProviders } from '@/components/AppProviders';
import { AppShell } from '@/components/AppShell';
import './globals.css';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'AarogyaTwin v1 — Consent-Governed Family Health Twin & Emergency SOS',
  description:
    'WCAG 2.2 AA accessible Family Health Twin, Pharmacy & Diagnostics Fulfillment, and Specialist-Led Loop 4B Emergency Coordination.',
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const rawLocale = await getLocale();
  const locale = isSupportedLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE;
  const messages = await getMessages();

  return (
    <html lang={locale}>
      <body>
        <NextIntlClientProvider locale={locale} messages={messages}>
          <AppProviders initialLocale={locale}>
            <AppShell>{children}</AppShell>
          </AppProviders>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
