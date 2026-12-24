/**
 * Spreadsheets run a cell that starts with one of these characters as a formula. A leading apostrophe makes it
 * text (OWASP, "CSV injection"). German suffixes such as "-heit" start that way too, so our importer undoes it.
 */
const FORMULA = /^['\s]*[=+\-@＝＋－＠]|^[\t\r\n]/;

export const guardCell = (value: string) => (FORMULA.test(value) ? `'${value}` : value);

export const unguardCell = (value: string) =>
  value.startsWith("'") && FORMULA.test(value.slice(1)) ? value.slice(1) : value;
