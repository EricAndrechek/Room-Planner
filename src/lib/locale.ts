/** The decimal separator of the browser's first language (`','` for most of Europe), else `'.'`. */
let cached: ',' | '.' | undefined;

export function localeDecimal(): ',' | '.' {
  if (cached) return cached;
  if (typeof navigator === 'undefined') return '.';
  try {
    const locale = navigator.languages?.[0] ?? navigator.language;
    const part = new Intl.NumberFormat(locale)
      .formatToParts(1.5)
      .find((p) => p.type === 'decimal')?.value;
    cached = part === ',' ? ',' : '.';
  } catch {
    cached = '.';
  }
  return cached;
}
