// Layout shared by every email the application sends.
import { INTL_LOCALE, type Locale } from '@selfbook/contracts';

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export function formatIn(
  date: Date,
  locale: Locale,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
) {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale], { ...options, timeZone }).format(date);
}

/** Intro lines, a table of rows, closing lines: the same content as text and HTML. */
export function render(
  subject: string,
  before: string[],
  rows: [string, string][],
  after: string[],
): RenderedEmail {
  const text = [...before, '', ...rows.map(([k, v]) => `${k}: ${v}`), '', ...after]
    .join('\n')
    .trim();
  const paragraph = (line: string) =>
    `<p style="margin:0 0 12px">${escapeHtml(line).replace(/(https?:\/\/\S+)/g, '<a href="$1">$1</a>')}</p>`;
  const table = rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 16px 4px 0;color:#666;vertical-align:top">${escapeHtml(k)}</td>` +
        `<td style="padding:4px 0;font-weight:600;white-space:pre-line">${escapeHtml(v)}</td></tr>`,
    )
    .join('');
  const html =
    `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:15px;color:#222;line-height:1.5">` +
    before.map(paragraph).join('') +
    `<table style="border-collapse:collapse;margin:0 0 16px">${table}</table>` +
    after.filter(Boolean).map(paragraph).join('') +
    `</body></html>`;
  return { subject, text, html };
}
