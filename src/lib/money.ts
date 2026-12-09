/** Formats minor units: formatMoney(1250, 'EUR') is "€12.50" in English. */
export const formatMoney = (minor: number, currency: string): string =>
  new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(minor / 100);
