import { unzipSync, strFromU8 } from "fflate";
import { tableFromGrid, type SourceTable } from "./tables";

/**
 * A small, read-only Excel (.xlsx) reader: each sheet becomes a table, its
 * headings found by the same rule as any other table. Dates are read as 2024-04-01, everything
 * else as the value stored; no formulas are evaluated.
 */
const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&amp;/g, "&");
const attr = (tag: string, name: string) => tag.match(new RegExp("\\b" + name + '="([^"]*)"'))?.[1];

const DAY = 86_400_000;
/** Which cell styles show a number as a date: Excel keeps dates as days counted from 1900 (or 1904). */
function dateStyles(xml: string): boolean[] {
  const custom = new Map<number, string>();
  for (const m of xml.matchAll(/<numFmt\b[^>]*>/g)) custom.set(Number(attr(m[0], "numFmtId")), decode(attr(m[0], "formatCode") ?? ""));
  const cells = xml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/)?.[1] ?? "";
  return [...cells.matchAll(/<xf\b[^>]*>/g)].map(m => {
    const id = Number(attr(m[0], "numFmtId") ?? 0);
    if ((id >= 14 && id <= 17) || id === 22) return true;
    // Quoted words, colours and escaped letters in a format are not date codes.
    const code = (custom.get(id) ?? "").replace(/"[^"]*"|\[[^\]]*\]|\\.|_./g, "");
    return /[dy]|mmm/i.test(code) && !/[#0]/.test(code.replace(/\.0+/g, ""));
  });
}
function asDate(raw: string, from1904: boolean): string {
  const n = Number(raw);
  // Before March 1900 Excel's own count is a day out; such a "date" is nearly always a number.
  if (!raw || !Number.isFinite(n) || n < (from1904 ? 0 : 61) || n > 2_958_465) return raw;
  const d = new Date(Math.round(((from1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30)) + n * DAY) / 1000) * 1000).toISOString();
  return n % 1 ? d.slice(0, 16).replace("T", " ") : d.slice(0, 10);
}

function column(ref: string): number {
  const letters = ref.replace(/\d+/g, "");
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

export function readXlsx(file: string, bytes: Uint8Array): SourceTable[] {
  const zip = unzipSync(bytes, { filter: f => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(f.name) });
  const text = (path: string) => zip[path] ? strFromU8(zip[path]) : "";
  const workbook = text("xl/workbook.xml");
  if (!workbook) throw new Error(file + ": not an Excel workbook");
  const dates = dateStyles(text("xl/styles.xml")), from1904 = /<workbookPr\b[^>]*\bdate1904="(1|true)"/.test(workbook);
  const rels = new Map<string, string>();
  for (const m of text("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(m[0], "Id"), target = attr(m[0], "Target");
    if (id && target) rels.set(id, "xl/" + target.replace(/^\/?xl\//, "").replace(/^\//, ""));
  }
  const shared: string[] = [];
  for (const m of text("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g))
    shared.push(decode([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join("")));
  const tables: SourceTable[] = [];
  for (const m of workbook.matchAll(/<sheet\b[^>]*\/?>/g)) {
    const name = decode(attr(m[0], "name") ?? "Sheet"), rid = attr(m[0], "r:id");
    const xml = rid && rels.has(rid) ? text(rels.get(rid)!) : "";
    if (!xml) continue;
    const grid: { r: number; cells: string[] }[] = [];
    for (const row of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const r = Number(attr(row[1], "r") ?? grid.length + 1);
      const cells: string[] = [];
      for (const c of (row[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attr(c[1], "r"), type = attr(c[1], "t"), body = c[2] ?? "";
        const idx = ref ? column(ref) : cells.length;
        let v = "";
        if (type === "inlineStr") v = decode([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join(""));
        else {
          const raw = body.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? "";
          v = type === "s" ? shared[Number(raw)] ?? "" : (!type || type === "n") && dates[Number(attr(c[1], "s") ?? 0)] ? asDate(raw, from1904) : decode(raw);
        }
        cells[idx] = v;
      }
      if (cells.some(x => x && x.trim())) grid.push({ r, cells: Array.from(cells, x => x ?? "") });
    }
    if (!grid.length) continue;
    const merged = [...xml.matchAll(/<mergeCell\b[^>]*>/g)].flatMap(m => {
      const [, a, from, to] = attr(m[0], "ref")?.match(/^([A-Z]+)(\d+):[A-Z]+(\d+)$/) ?? [];
      return a && Number(to) > Number(from) ? [{ column: column(a), from: Number(from), to: Number(to) }] : [];
    });
    tables.push(tableFromGrid({ name: file + " · " + name, file, format: "xlsx", ...(merged.length ? { merged } : {}) }, grid.map(g => g.cells), grid.map(g => g.r)));
  }
  if (!tables.length) throw new Error(file + ": no sheets with data");
  return tables;
}
