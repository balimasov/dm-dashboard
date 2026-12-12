/** Fixed-locale number formatting for the calculator's figures (the app is English-only, and a tabular figure must not change with the browser's locale). */
export function num(value: number, digits = 0): string {
  return value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
