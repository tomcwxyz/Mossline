import { recogniseTable } from "./recognise";
import { isNotTicked, isTick } from "./shape";
import { isDate, isFigure, notARecord, type SourceTable } from "./tables";

/**
 * People often write a name once and leave it out of the rows beneath, because
 * on the page it is obvious. Merged cells and ditto marks say so outright and
 * are always read that way. A blank cell might only mean "not known", so it is
 * read that way when the table is clearly laid out in groups, and otherwise
 * left for a person to say.
 */
const DITTO = /^([-–—]?\s*["”“〃″]\s*[-–—]?|''|ditto|do\.|(the )?same as above|as above)$/i;
export const isDitto = (v: string) => DITTO.test(v.trim());

const empty = (v: string | undefined) => !v || !v.trim();
const isRecordRow = (row: string[], table: SourceTable) => !row.every(empty) && !notARecord(row, table.headings.length);
const numberOf = (table: SourceTable, r: number) => table.recordNumbers?.[r] ?? table.firstRecordNumber + r;
/** Cells an Excel merge covers, as "row:column". Merges that start in or above the headings are layout, not data. */
function mergedCells(table: SourceTable): Set<string> {
  const out = new Set<string>();
  if (!table.merged?.length) return out;
  const numbers = new Set(table.rows.map((_, r) => numberOf(table, r)));
  for (const m of table.merged) if (numbers.has(m.from)) for (const n of numbers) if (n > m.from && n <= m.to) out.add(n + ":" + m.column);
  return out;
}

export interface SameAsAbove {
  /** Columns whose blank cells clearly repeat the row above. */
  blank: string[];
  /** Columns where they might: only a person can say. */
  maybe: string[];
}

/** Which leading columns are written once per group, judging by the layout alone. */
export function sameAsAbove(table: SourceTable): SameAsAbove {
  const out: SameAsAbove = { blank: [], maybe: [] };
  if (table.format === "json") return out;
  const merged = mergedCells(table);
  const rows = table.rows.flatMap((cells, r) => isRecordRow(cells, table) ? [{ cells, n: numberOf(table, r) }] : []);
  for (let c = 0; c < table.headings.length - 1; c++) {
    const missing = rows.map(r => empty(r.cells[c]) && !merged.has(r.n + ":" + c));
    const gaps = rows.filter((_, i) => missing[i]);
    if (!gaps.length || missing[0] || /\b(id|ref|reference|number|no|code|e-?mail|phone)\b/i.test(table.headings[c])) break;
    // An outline: a cell is only left out where everything to its left is too.
    if (gaps.some(r => r.cells.slice(0, c).some(v => !empty(v)))) break;
    const values = rows.map(r => (r.cells[c] ?? "").trim());
    const written = values.filter(v => v && !isDitto(v));
    if (written.some(v => isTick(v) || isNotTicked(v) || (isFigure(v) && !/^(19|20)\d\d$/.test(v)))) break;
    // A name repeated in full on the next row shows that this column is not written once per group.
    const once = !values.some((v, i) => v && !isDitto(v) && v.toLowerCase() === values[i + 1]?.toLowerCase()) &&
      new Set(written.map(v => v.toLowerCase())).size >= written.length * 0.8;
    // Each row beneath must still say something of its own in words.
    const detail = table.headings.some((_, k) => k > c && gaps.every(r => {
      const v = (r.cells[k] ?? "").trim();
      return /\p{L}{2}/u.test(v) && !isTick(v) && !isNotTicked(v) && !isFigure(v) && !isDate(v);
    }));
    // Once one column needs a person's answer, so do those nested inside it.
    (!out.maybe.length && once && detail && gaps.length >= 2 && gaps.length >= rows.length * 0.25 ? out.blank : out.maybe).push(table.headings[c]);
  }
  return out;
}

/** The table with left-out cells filled in from above, noting which cells those were. `blank` names the columns whose empty cells count. */
export function fillFromAbove(table: SourceTable, blank: readonly string[] = []): SourceTable {
  const merged = mergedCells(table);
  const leading = table.headings.flatMap((h, c) => blank.includes(h) ? [c] : []);
  if (!merged.size && !leading.length && !table.rows.some(r => r.some(isDitto))) return table;
  const last: (string | undefined)[] = [];
  const carried: number[][] = [];
  let open = false;
  const rows = table.rows.map((cells, r) => {
    carried[r] = [];
    if (!isRecordRow(cells, table)) { if (cells.every(empty)) open = false; return cells; }
    const n = numberOf(table, r), next = [...cells];
    // Excel leaves blank rows out of the file; the row numbers show where they were.
    if (r > 0 && n > numberOf(table, r - 1) + 1) open = false;
    for (let c = 0; c < table.headings.length; c++) {
      const v = cells[c] ?? "", at = leading.indexOf(c);
      if (!empty(v) && !isDitto(v)) {
        last[c] = v;
        // A new group: what was written lower down the outline belonged to the old one.
        if (at >= 0) for (const deeper of leading.slice(at + 1)) last[deeper] = undefined;
        continue;
      }
      const above = last[c];
      if (above === undefined) continue;
      if (!empty(v) || merged.has(n + ":" + c) || (open && at >= 0 && leading.slice(0, at).every(k => empty(cells[k]) || isDitto(cells[k])))) {
        while (next.length < c) next.push("");
        next[c] = above; carried[r].push(c);
      }
    }
    open = true;
    return next;
  });
  return carried.some(c => c.length) ? { ...table, rows, carried } : table;
}

/** A table as Mossy proposes to read it. In a layout Mossy knows, such as 360Giving, a blank means the source left it blank. */
export function proposeReading(table: SourceTable): SameAsAbove & { table: SourceTable } {
  const found = recogniseTable(table)[0]?.builtIn ? { blank: [], maybe: [] } : sameAsAbove(table);
  return { ...found, table: fillFromAbove(table, found.blank) };
}
