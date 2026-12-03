/** A calendar date as `YYYY-MM-DD` in the browser's time zone. */
export function isoDate(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** The downloaded recovery codes: what they belong to (header lines), then one code per line. */
export function recoveryCodesFile(header: string[], codes: string[]): string {
  return [...header, '', ...codes, ''].join('\n');
}
