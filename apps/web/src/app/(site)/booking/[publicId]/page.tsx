import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { googleCalendarUrl } from '@selfbook/contracts';

import styles from '@/booking/booking.module.scss';
import { addressLines, displayPhone, mapUrl } from '@/landing/format';
import { Footer } from '@/landing/footer';
import landing from '@/landing/landing.module.scss';
import {
  bookingCalendarEvent,
  bookingTitle,
  confirmationPath,
  getPublicBooking,
} from '@/lib/booking';
import {
  formatBookingDate,
  formatBookingTime,
  formatDuration,
  formatServicePrice,
} from '@/lib/format';
import { applyLandingLocale } from '@/lib/locale';
import { getLandingSalon } from '@/lib/salon';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ publicId: string }> };

export async function generateMetadata(): Promise<Metadata> {
  const salon = await getLandingSalon();
  const t = await getTranslations({
    locale: salon.landingLanguage,
    namespace: 'landing.confirmation',
  });
  return {
    title: [t('title'), salon.name].filter(Boolean).join(' · '),
    // The URL is the only key to this page: keep it out of search engines and referrers.
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
  };
}

/** Guest confirmation page (spec §7). Shows no personal data of the guest. */
export default async function BookingConfirmationPage({ params }: Params) {
  const locale = await applyLandingLocale();
  const { publicId } = await params;
  const [booking, salon] = await Promise.all([getPublicBooking(publicId), getLandingSalon()]);
  if (!booking) notFound();

  const t = await getTranslations('landing.confirmation');
  const tServices = await getTranslations('landing.services');
  const tz = salon.timezone;
  const cancelled = booking.status === 'CANCELLED';
  const phone = salon.phone ? displayPhone(salon.phone) : null;
  const address = addressLines(salon.address);
  const map = mapUrl(salon);
  const durationMin = booking.items.reduce((sum, i) => sum + i.durationMin, 0);
  const price = booking.items
    .map((i) =>
      formatServicePrice(i, salon.currency, locale, {
        from: (p) => tServices('priceFrom', { price: p }),
        onRequest: tServices('priceOnRequest'),
      }),
    )
    .join(' + ');
  const event = bookingCalendarEvent(booking, salon, locale, (p) =>
    t('callToChange', { phone: p }),
  );

  return (
    <div className={landing.page}>
      <main className={landing.section}>
        <div className={landing.container}>
          <p>
            <Link className={landing.link} href="/">
              ← {salon.name || t('back')}
            </Link>
          </p>
          <div className={styles.confirmation}>
            <h1 className={landing.sectionTitle}>{cancelled ? t('cancelledTitle') : t('title')}</h1>
            {!cancelled && <p className={styles.lead}>{t('lead')}</p>}

            <dl className={styles.details}>
              <div className={styles.detailsRow}>
                <dt>{t('service')}</dt>
                <dd>{bookingTitle(booking, locale)}</dd>
              </div>
              <div className={styles.detailsRow}>
                <dt>{t('date')}</dt>
                <dd>{formatBookingDate(booking.startsAt, locale, tz)}</dd>
              </div>
              <div className={styles.detailsRow}>
                <dt>{t('time')}</dt>
                <dd>
                  {formatBookingTime(booking.startsAt, locale, tz)}–
                  {formatBookingTime(booking.endsAt, locale, tz)}
                </dd>
              </div>
              <div className={styles.detailsRow}>
                <dt>{t('duration')}</dt>
                <dd>{formatDuration(durationMin)}</dd>
              </div>
              <div className={styles.detailsRow}>
                <dt>{t('price')}</dt>
                <dd>{price}</dd>
              </div>
              {address.length > 0 && (
                <div className={styles.detailsRow}>
                  <dt>{t('address')}</dt>
                  <dd>
                    {[salon.name, ...address].filter(Boolean).join(', ')}
                    {map && (
                      <>
                        {' · '}
                        <a
                          className={landing.link}
                          href={map}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {t('showOnMap')}
                        </a>
                      </>
                    )}
                  </dd>
                </div>
              )}
              {phone && (
                <div className={styles.detailsRow}>
                  <dt>{t('phone')}</dt>
                  <dd>
                    <a className={landing.link} href={`tel:${salon.phone}`}>
                      {phone}
                    </a>
                  </dd>
                </div>
              )}
            </dl>

            {!cancelled && (
              <section className={styles.step} aria-labelledby="add-to-calendar">
                <h2 id="add-to-calendar" className={styles.stepTitle}>
                  {t('addToCalendar')}
                </h2>
                <div className={styles.actions}>
                  <a
                    className={styles.actionButton}
                    href={`${confirmationPath(booking.publicId)}/calendar.ics`}
                    download="booking.ics"
                  >
                    {t('downloadIcs')}
                  </a>
                  <a
                    className={styles.actionButton}
                    href={googleCalendarUrl(event)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t('googleCalendar')}
                  </a>
                </div>
                {/* Moved (version > 1): an entry added earlier, e.g. through the Google link,
                    is not updated by itself, so adding again would leave a duplicate. */}
                {booking.version > 1 && <p className={styles.notice}>{t('movedCalendarHint')}</p>}
              </section>
            )}

            <p className={styles.notice}>
              {phone ? (
                <>
                  {t('callToChangePrefix')}{' '}
                  <a className={landing.link} href={`tel:${salon.phone}`}>
                    {phone}
                  </a>
                  .
                </>
              ) : (
                t('contactToChange')
              )}
            </p>
          </div>
        </div>
      </main>
      <Footer salonName={salon.name} />
    </div>
  );
}
