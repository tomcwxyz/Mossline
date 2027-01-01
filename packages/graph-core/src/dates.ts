import type { SourceTable } from "./sources/tables";

/**
 * Dates as people type them. "2024-04-01" and "1 April 2024" say one thing;
 * "01/04/2024" is the first of April or the fourth of January depending on
 * who typed it. The file usually settles it: one 25/04/2024 shows that days
 * come first. When nothing does, the order is assumed and the person is told.
 */
export type DateOrder = "dmy" | "mdy";
export interface ReadDate { year: number; month?: number; day?: number }

/** The value a link's date was read as, kept beside the date as the file wrote it. */
export const DATE_READ_AS = "Date read as";
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const FULL = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const NUMBERS = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})(?:[ T,]+\d{1,2}[:.]\d{2}.*)?$/;
const century = (y: string) => y.length === 4 ? +y : +y + (+y < 50 ? 2000 : 1900);
const plausible = (y: number) => y >= 1800 && y <= 2200;
const monthNamed = (w: string) => {
  const k = w.toLowerCase().replace(/\.$/, "");
  return k === "sept" ? 9 : (MONTHS.indexOf(k) + 1) || (FULL.indexOf(k) + 1);
};
function real(year: number, month: number, day?: number): ReadDate | null {
  if (!plausible(year) || month < 1 || month > 12) return null;
  if (day === undefined) return { year, month };
  return day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate() ? { year, month, day } : null;
}

/** Without an order, a date that could be read two ways gives only its year. */
export function readDate(text: string, order?: DateOrder): ReadDate | null {
  const v = text.trim();
  let m = v.match(/^(\d{4})([-/.])(\d{1,2})(?:\2(\d{1,2}))?(?=$|[ T,])/);
  if (m) return real(+m[1], +m[3], m[4] ? +m[4] : undefined);
  m = v.match(NUMBERS);
  if (m) {
    const year = century(m[4]), dmy = real(year, +m[3], +m[1]), mdy = real(year, +m[1], +m[3]);
    if (!dmy || !mdy || +m[1] === +m[3]) return dmy ?? mdy;
    return order === "dmy" ? dmy : order === "mdy" ? mdy : plausible(year) ? { year } : null;
  }
  m = v.match(/^(\d{1,2})[/.-](\d{4})$/);
  if (m) return real(+m[2], +m[1]);
  // 1 April 2024 · Mon 1st Apr 2024 · 01-Apr-24 · April 2024 · Apr-24
  m = v.match(/^(?:[a-z]{3,9},?\s+)?(?:(\d{1,2})(?:st|nd|rd|th)?(?:\s+of)?[\s-]+)?([a-z]{3,9}\.?),?[\s-]+'?(\d{4}|\d{2})(?:[ ,]+\d{1,2}[:.]\d{2}.*)?$/i);
  if (m && monthNamed(m[2])) return real(century(m[3]), monthNamed(m[2]), m[1] ? +m[1] : undefined);
  // April 1, 2024
  m = v.match(/^([a-z]{3,9}\.?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i);
  return m && monthNamed(m[1]) ? real(+m[3], monthNamed(m[1]), +m[2]) : null;
}
const two = (n: number) => String(n).padStart(2, "0");
export const isoDate = (d: ReadDate) => d.year + (d.month ? "-" + two(d.month) + (d.day ? "-" + two(d.day) : "") : "");
/** True when day-first and month-first give two different real dates. */
export function couldBeEither(text: string): boolean {
  const a = readDate(text, "dmy"), b = readDate(text, "mdy");
  return !!a && !!b && isoDate(a) !== isoDate(b);
}

export interface TableDates {
  order: DateOrder;
  /** "shown": the file settles it. "mixed": it holds both kinds. "assumed": nothing says. "chosen": a person said. */
  how: "shown" | "mixed" | "assumed" | "chosen";
  /** The first date in the table that could be read either way. */
  example: string;
}
/** How a table writes its dates, or null when none of them could be read two ways. */
export function tableDates(table: SourceTable): TableDates | null {
  let example = "", dayFirst = 0, monthFirst = 0;
  table.headings.forEach((_, c) => {
    const some = table.rows.slice(0, 500).map(r => (r[c] ?? "").trim()).filter(Boolean);
    if (!some.some(v => NUMBERS.test(v)) || some.filter(v => readDate(v, "dmy")).length * 2 < some.length) return;
    for (const row of table.rows) {
      const v = (row[c] ?? "").trim(), m = v.match(NUMBERS);
      if (!m) continue;
      if (couldBeEither(v)) example ||= v;
      else if (+m[1] > 12) dayFirst++;
      else if (+m[3] > 12) monthFirst++;
    }
  });
  if (!example) return null;
  if (table.dateOrder) return { order: table.dateOrder, how: "chosen", example };
  if (dayFirst && monthFirst) return { order: dayFirst >= monthFirst ? "dmy" : "mdy", how: "mixed", example };
  return dayFirst || monthFirst ? { order: dayFirst ? "dmy" : "mdy", how: "shown", example } : { order: "dmy", how: "assumed", example };
}

const KEYS = ["awarddate", "dateawarded", "date", "startdate", "fundingdate", "eventdate", "dateofevent", "sessiondate", "meetingdate", "activitydate", "when", "year"];
const keyOf = (k: string) => k.toLowerCase().replace(/[^a-z]/g, "");
/** The date a link or record carries, as its source wrote it. */
export function writtenDate(properties: Record<string, unknown>): string {
  const byKey = new Map(Object.entries(properties).map(([k, v]) => [keyOf(k), v]));
  for (const k of KEYS) { const v = byKey.get(k); if (typeof v === "string" && v.trim()) return v.trim(); }
  return "";
}
/** The source's own name for the column a date comes from. */
export function writtenDateColumn(properties: Record<string, unknown>): string {
  const byKey = new Map(Object.entries(properties).map(([k, v]) => [keyOf(k), [k, v] as const]));
  for (const k of KEYS) { const at = byKey.get(k); if (at && (typeof at[1] === "number" || typeof at[1] === "string" && at[1].trim())) return at[0]; }
  return "";
}
/** When something happened, as precisely as its source says and no more. */
export function recordedDate(properties: Record<string, unknown> | undefined): ReadDate | null {
  if (!properties) return null;
  const readAs = properties[DATE_READ_AS];
  if (typeof readAs === "string") { const d = readDate(readAs); if (d) return d; }
  const byKey = new Map(Object.entries(properties).map(([k, v]) => [keyOf(k), v]));
  for (const k of KEYS) {
    const v = byKey.get(k);
    if (typeof v === "number" && Number.isInteger(v) && plausible(v)) return { year: v };
    if (typeof v !== "string") continue;
    const d = readDate(v);
    if (d) return d;
    const year = v.match(/(?:^|\D)(18\d{2}|19\d{2}|20\d{2}|21\d{2})(?:\D|$)/);
    if (year) return { year: +year[1] };
  }
  return null;
}
