import { suggestFundingMapping } from "../funding";
import { BUILT_IN_SHAPES } from "./builtin";
import { yearOf } from "../series";
import { headingIndex, isNotTicked, isPlainTick, isTick, normaliseHeading, parseShape, splitNames, templateResolves, type RecordTemplate, type Shape } from "./shape";
import { isDate, isFigure, notARecord, type SourceTable } from "./tables";

/**
 * Recognising a table: score each known shape by the headings it needs, and
 * when none fits, describe the table with a suggested shape built from its
 * own headings. Suggestions are starting points for a person to check.
 */
export interface ShapeMatch { shape: Shape; score: number; builtIn: boolean }

const alt = (h: string) => h.split("|");
export function recogniseTable(table: SourceTable, shapes: Shape[] = BUILT_IN_SHAPES): ShapeMatch[] {
  const index = headingIndex(table.headings);
  const has = (h: string) => alt(h).some(a => index.has(normaliseHeading(a)));
  const out: ShapeMatch[] = [];
  for (const shape of shapes) {
    const all = shape.match?.all ?? [], any = shape.match?.any ?? [];
    if (!all.length || !all.every(has)) continue;
    const anyHits = any.filter(has).length;
    if (any.length && anyHits === 0) continue;
    out.push({ shape, score: all.length * 3 + anyHits, builtIn: true });
  }
  out.sort((a, b) => b.score - a.score);
  const suggested = suggestShape(table);
  if (suggested) out.push({ shape: suggested, score: 0, builtIn: false });
  return out;
}

/** The first heading matching the words, in the order the words are listed. */
const pick = (headings: string[], words: string[]) => {
  for (const w of words) { const h = headings.find(x => normaliseHeading(x) === normaliseHeading(w)); if (h) return h; }
  return "";
};
/** Columns that name what a row is connected to, by what their heading says. */
const CONNECTS: { re: RegExp; one?: boolean; directed?: boolean; organisation?: boolean; type?: string }[] = [
  { re: /\bpartners?\b/i, organisation: true },
  { re: /\bwork(s|ing)?( closely)? with\b/i, type: "works with" },
  { re: /\bcollaborat(ors?|es|ing)\b|\b(linked|connected|related) (to|with)\b/i },
  { re: /\bdepends on\b|\bblocked by\b|\bmembers? of\b/i, directed: true },
  { re: /\breports to\b|\bline manager\b|\bmanaged by\b|\bparent (organi[sz]ation|company|body)\b/i, one: true, directed: true }
];
const ABOUT_ONLY = /\b(number|no|count|total|how many|types?|status|dates?|since|email|phone|id|url|website|role|score|rating|amount|value|notes?|description)\b/i;
const short = (h: string, n = 50) => h.length > n ? h.slice(0, n - 1) + "…" : h;

/** Suggested list columns: the heading must say they connect, and the cells must hold names. */
function connections(table: SourceTable, used: string[]) {
  return table.headings.flatMap((h, i) => {
    const rule = CONNECTS.find(c => c.re.test(h));
    if (!rule || used.includes(h) || ABOUT_ONLY.test(h) || /[{}|]/.test(h) || h.length > 150) return [];
    const cells = table.rows.slice(0, 500).map(r => (r[i] ?? "").trim()).filter(Boolean);
    const names = cells.filter(c => /\p{L}/u.test(c) && !/^(y|n|yes|no|true|false|x)$/i.test(c) &&
      splitNames(c, undefined, !rule.one).every(n => n.length <= 100));
    if (!names.length || names.length * 2 < cells.length) return [];
    return [{ heading: h, ...rule, type: rule.type ?? short(h.replace(/\(.*?\)|[?:]+\s*$/g, "").trim().toLowerCase(), 80) }];
  }).slice(0, 4);
}

/**
 * Columns that make a grid of ticks: who came to what, who has which skill.
 * Crosses and ticks need two such columns. Yes/no and 1/0 are also how forms
 * record consent or membership, so those must fill most of the table.
 */
function tickColumns(table: SourceTable, label: string): string[] {
  const rows = table.rows.slice(0, 500).filter(row => !notARecord(row, table.headings.length));
  const columns = table.headings.map((h, i) => ({ h, cells: rows.map(r => r[i] ?? "") }))
    .filter(c => c.h !== label && !/^Column \d+$/.test(c.h) && !/[{}|]/.test(c.h) && c.h.length <= 300 && c.cells.some(v => isTick(v)));
  const plain = columns.filter(c => c.cells.every(v => isPlainTick(v) || isNotTicked(v)));
  if (plain.length >= 2) return plain.map(c => c.h).slice(0, 200);
  const loose = columns.filter(c => c.cells.every(v => isTick(v) || isNotTicked(v)));
  return loose.length >= 4 && loose.length >= (table.headings.length - 1) * 0.75 ? loose.map(c => c.h).slice(0, 200) : [];
}
/** Headings that are years, over cells that are mostly figures. */
function yearColumns(table: SourceTable): string[] {
  const rows = table.rows.slice(0, 500).filter(row => !notARecord(row, table.headings.length));
  const years = table.headings.filter((h, i) => {
    if (yearOf(h) === null) return false;
    const cells = rows.map(r => (r[i] ?? "").trim()).filter(Boolean);
    return cells.filter(isFigure).length * 2 >= cells.length;
  });
  return years.length >= 2 ? years : [];
}

const SUPPLIER = ["supplier", "suppliername", "nameofsupplier", "payee", "payeename", "vendor", "vendorname", "paidto", "merchant", "merchantname"];
/**
 * A list of spending: a supplier, an amount and a date on every row. Not one
 * whose rows have names of their own, such as a register of contracts.
 */
function spending(table: SourceTable) {
  const h = table.headings, supplier = pick(h, SUPPLIER);
  if (!supplier || h.some(x => x !== supplier && /^(label|name|event ?name|session)$|\b(title|contract)\b/i.test(x.trim()))) return null;
  const rows = table.rows.slice(0, 500).filter(row => !notARecord(row, h.length));
  const mostly = (x: string, is: (v: string) => boolean) => {
    const cells = rows.map(r => (r[h.indexOf(x)] ?? "").trim()).filter(Boolean);
    return cells.length > 0 && cells.filter(is).length * 2 > cells.length;
  };
  const amount = h.find(x => /\b(amount|net|gross|total|value|paid|cost|price|spend|payment|debit)\b|£/i.test(x) && mostly(x, isFigure));
  const dated = (v: string) => isDate(v) || /^(\d{1,2}(st|nd|rd|th)?[\s-])?[a-z]{3,9}[\s-](19|20)?\d\d$/i.test(v);
  const dates = h.filter(x => x !== supplier && !/[{}|]/.test(x) && mostly(x, dated));
  // When it was paid says more than when it was invoiced or due.
  const date = dates.find(x => /\b(paid|payment)\b/i.test(x)) ?? dates.find(x => /^date$/i.test(x.trim())) ?? dates[0];
  return amount && date ? { supplier, date } : null;
}

/** What separates several tags in one cell. A comma counts only if a piece also turns up in another cell. */
function tagSeparator(table: SourceTable, heading: string): string {
  const i = table.headings.indexOf(heading);
  const cells = table.rows.slice(0, 500).map(r => r[i] ?? "").filter(c => c.trim());
  if (cells.some(c => c.includes(";"))) return ";";
  if (cells.some(c => c.includes("|")) || !cells.some(c => c.includes(","))) return "|";
  const times = new Map<string, number>();
  for (const c of cells) for (const p of new Set(c.toLowerCase().split(",").map(x => x.trim()))) times.set(p, (times.get(p) ?? 0) + 1);
  return cells.some(c => c.includes(",") && c.toLowerCase().split(",").some(p => (times.get(p.trim()) ?? 0) > 1 &&
    cells.some(other => other !== c && other.toLowerCase().split(",").some(q => q.trim() === p.trim())))) ? "," : "|";
}
/** Shape ids are short; a long file name keeps its start and a number made from the whole. */
const suggestedId = (name: string) => {
  const id = "suggested:" + name;
  if (id.length <= 80) return id;
  let hash = 0;
  for (const c of name) hash = (hash * 31 + c.codePointAt(0)!) >>> 0;
  return id.slice(0, 68) + "~" + hash.toString(36);
};

const brace = (h: string) => h ? "{" + h + "}" : "";
const schemeFor = (h: string) => /charity/i.test(h) ? "charity" as const : /company/i.test(h) ? "company" as const : "orgid" as const;

/** A shape built from the table's own headings, for anything unrecognised. */
export function suggestShape(table: SourceTable): Shape | null {
  const h = table.headings;
  if (!h.length) return null;
  const base = { kind: "mossline-shape" as const, version: 1 as const, id: suggestedId(table.name), match: { all: [], any: [] } };

  // Grants without the 360Giving headings: funder, recipient and an amount, date or grant ID.
  const f = suggestFundingMapping(h);
  if (f.funder && f.recipient && (f.amount || f.date || f.grantId)) {
    return parseShape({ ...base, name: "Grants (funder to recipient)", each: "Each row is a grant from a funder to a recipient.",
      records: [
        { key: "funder", type: "funder", label: brace(f.funder), identifiers: f.funderId ? [{ value: brace(f.funderId), scheme: schemeFor(f.funderId) }] : [] },
        { key: "recipient", type: "organisation", label: brace(f.recipient),
          identifiers: f.recipientId ? [{ value: brace(f.recipientId), scheme: schemeFor(f.recipientId) }] : [], region: brace(f.region) || undefined },
        { key: "grant", type: "project", label: brace(f.title || f.grantId) || "{" + f.recipient + "}", fields: "row",
          identifiers: f.grantId ? [{ value: brace(f.grantId), scheme: "raw" }] : [], description: brace(f.description) || undefined,
          tags: f.themes ? [{ value: brace(f.themes), split: ";" }] : [],
          grant: { from: "funder", to: "recipient", amount: brace(f.amount) || undefined, currency: brace(f.currency) || undefined,
            date: brace(f.date) || undefined, programme: brace(f.programme) || undefined } }],
      links: [] });
  }

  const from = pick(h, ["from", "source", "sourceentity", "sourceorganisation", "fromname"]);
  const to = pick(h, ["to", "target", "targetentity", "targetorganisation", "toname"]);
  const kind = pick(h, ["type", "relationship", "relationshiptype", "connectiontype", "link", "linktype"]);
  if (from && to) {
    const sign = pick(h, ["polarity", "effect", "sign"]), dir = pick(h, ["direction"]);
    return parseShape({ ...base, name: "Links between named records", each: "Each row links one named record to another.",
      records: [], links: [{ from: { ref: brace(from) }, to: { ref: brace(to) }, type: kind ? brace(kind) : "connected", fields: "row",
        ...(sign ? { polarity: brace(sign) } : {}), ...(dir ? { direction: brace(dir) } : {}) }] });
  }

  // Figures by year with a column saying what is measured: each row is one measure of one thing.
  const years = yearColumns(table);
  const measure = pick(h, ["indicator", "indicatorname", "measure", "measurename", "metric", "metricname", "kpi", "statistic", "variable"]);
  if (years.length && measure) {
    const about = pick(h, ["organisation", "organisationname", "organization", "project", "programme", "name", "ward", "area", "areaname", "borough",
      "district", "localauthority", "region", "county", "town", "city", "place"]) ||
      h.find(x => x !== measure && !years.includes(x) && !/[{}|]/.test(x) && !ABOUT_ONLY.test(x) && !/\b(code|unit|source)\b/i.test(x)) || "";
    if (about) return parseShape({ ...base, name: "Figures by year",
      each: "Each row gives “" + short(about, 40) + "” yearly figures for one “" + short(measure, 40) + "”.",
      records: [{ key: "about", label: brace(about), type: /organi[sz]ation/i.test(about) ? "organisation" : /project|programme/i.test(about) ? "project"
        : /\b(ward|area|borough|district|authority|region|county|town|city|place)\b/i.test(about) ? "place" : "other" },
        { key: "measure", type: "topic", label: brace(measure) }],
      links: [{ from: "about", to: "measure", type: "has yearly figures for", direction: "directed", fields: "row" }] });
  }

  // Spending: each row is a payment of its own, joined to one record for its supplier.
  const paid = spending(table);
  if (paid) {
    const taken = pick(h, ["description", "summary", "purpose", "details", "narrative", "notes"]);
    const kinds = pick(h, ["category", "expensetype", "expensearea", "expenditurecategory", "type"]);
    const also = ([["organisation", ["organisation", "organisationname", "organization", "bodyname", "body"]], ["project", ["project", "projectname", "programme"]],
      ["funder", ["funder", "fundername"]]] as const).map(([t, words]) => ({ t, col: pick(h, [...words]) })).filter(x => x.col);
    return parseShape({ ...base, name: "Spending", each: "Each row is one payment, named by its “" + short(paid.supplier, 40) + "” and “" + short(paid.date, 40) + "”.",
      records: [{ key: "row", type: "other", label: brace(paid.supplier) + " · {" + paid.date + "|\"undated\"}", fields: "row", description: brace(taken) || undefined,
        tags: kinds ? [{ value: brace(kinds), split: "|" }] : [] },
        { key: "supplier", type: "organisation", label: brace(paid.supplier) },
        ...also.map(a => ({ key: a.t, type: a.t, label: brace(a.col) }))],
      // The link is called what the file calls it: a row may be an invoice, an order or a payment.
      links: [{ from: "row", to: "supplier", type: short(paid.supplier.replace(/\s+name$/i, "").toLowerCase(), 80), direction: "directed", fields: [paid.supplier],
          properties: { Date: brace(paid.date) } },
        ...also.map(a => ({ from: "row", to: a.t, type: "listed together in source", fields: [a.col] }))] });
  }

  // Repeated event/activity rows are records in their own right. Choosing
  // Organisation as the main label otherwise collapses several events into
  // one organisation and silently loses their dates and observations.
  const label = pick(h, ["label", "name", "event", "eventname", "session", "sessionname",
    "activity", "activityname", "organisation", "organisationname", "organization",
    "organizationname", "title", "entity", "project", "projectname", "charityname", "companyname", "contracttitle", "contractname", "contract", ...SUPPLIER])
    // A survey asks "Which organisation are you from?" after its timestamp.
    || h.find(x => /\borgani[sz]ation\b|\bname\b/i.test(x) && !ABOUT_ONLY.test(x) && !/[{}|]/.test(x) && !CONNECTS.some(c => c.re.test(x))) || h[0];
  const typeCol = pick(h, ["type", "elementtype", "entitytype", "category", "kind"]);
  const idCol = pick(h, ["id", "identifier", "orgid", "organisationidentifier", "reference", "ref"]);
  const charityCol = pick(h, ["charitynumber", "registeredcharitynumber", "charityno", "charityregistrationnumber", "regcharitynumber"]);
  const companyCol = pick(h, ["companynumber", "companyno", "companyregistrationnumber", "crn"]);
  const lat = pick(h, ["latitude", "lat"]), lon = pick(h, ["longitude", "lon", "lng", "long"]);
  const postcode = pick(h, ["postcode", "postalcode", "post code", "zip"]);
  const region = pick(h, ["region", "area", "geographicreach", "localauthority", "county"]);
  const description = pick(h, ["description", "summary", "about", "activities", "notes"]);
  const tags = pick(h, ["tags", "themes", "topics", "theme", "topic", "keywords", "areasofwork", "areaofwork", "focusareas", "sectors", "sector"]);
  const looksLikeOrg = /organi[sz]ation|charity|company|org|supplier|vendor/i.test(label);
  const record: RecordTemplate = {
    key: "row", label: brace(label),
    type: typeCol ? brace(typeCol) : looksLikeOrg ? "organisation" : "other", typeFallback: looksLikeOrg ? "organisation" : "other",
    identifiers: [
      ...(idCol ? [{ value: brace(idCol), scheme: /org/i.test(idCol) ? "orgid" as const : "local" as const }] : []),
      ...(charityCol ? [{ value: brace(charityCol), scheme: "charity" as const }] : []),
      ...(companyCol ? [{ value: brace(companyCol), scheme: "company" as const }] : [])],
    description: brace(description) || undefined, region: brace(region) || undefined,
    tags: tags ? [{ value: brace(tags), split: tagSeparator(table, tags) }] : [],
    place: lat || lon || postcode ? { latitude: brace(lat) || undefined, longitude: brace(lon) || undefined, postcode: brace(postcode) || undefined } : undefined,
    fields: "row"
  };
  // Other columns that name things (organisation + project + funder) become linked records.
  const named = (["organisation", "project", "funder"] as const).map(t => ({ t, col: pick(h, t === "organisation"
    ? ["organisation", "organisationname", "organization", "organizationname"]
    : t === "project" ? ["project", "projectname", "programme", "initiative"] : ["funder", "fundername", "foundation", "fundingbody", "donor"]) }))
    .filter(x => x.col && x.col !== label);
  // Cells listing partners, or who someone reports to, become links to each name. The heading is the
  // file's own word for the connection, so it is what the link is called.
  const ticks = tickColumns(table, label);
  const lists = connections(table, [label, typeCol, idCol, tags, description, region, ...named.map(n => n.col), ...ticks].filter(Boolean));
  const listRecords = lists.map((l, i): RecordTemplate => ({ key: "list" + (i + 1), label: brace(l.heading), list: l.one ? "one" : "many",
    type: l.organisation ? "organisation" : record.typeFallback! }));
  const listLinks = lists.map((l, i) => ({ from: "row", to: "list" + (i + 1), type: l.type,
    direction: l.directed ? "directed" as const : "undirected" as const, fields: [l.heading] }));
  if (ticks.length) {
    listRecords.push({ key: "ticked", label: "", marks: ticks, type: "other" });
    const attended = /attend|register|sign.?in/i.test(table.name) || table.rows.slice(0, 500).some(r => r.some(c => /^(attended|present)$/i.test(c.trim())));
    listLinks.push({ from: "row", to: "ticked", type: attended ? "attended" : "ticked for", direction: "directed", fields: [] });
  }
  const tickNote = ticks.length ? " It is connected to each of the " + ticks.length + " columns it ticks." : "";
  const connected = tickNote || (lists.length ? " It is connected to the names in " + lists.slice(0, 2).map(l => "“" + short(l.heading, 30) + "”").join(" and ") + "." : "");
  if (named.length) {
    const labelType = pick(h, ["project", "projectname", "programme", "initiative"]) === label ? "project" : record.type;
    return parseShape({ ...base, name: "Rows naming several records", each: "Each row names " + [label, ...named.map(n => n.col)].map(x => short(x, 25)).join(", ") + "." + connected,
      records: [{ ...record, type: labelType }, ...named.map(n => ({ key: n.t, type: n.t, label: brace(n.col) })), ...listRecords],
      // Co-occurrence in a row is recorded, but its social meaning is NOT.
      // "Organisation, Project, Funder" does not by itself prove delivery,
      // partnership or an awarded grant. Keep the link explicitly neutral.
      links: [...named.map(n => ({ from: "row", to: n.t, type: "listed together in source", fields: "row" as const })), ...listLinks] });
  }
  return parseShape({ ...base, name: "List of records", each: "Each row is one record named in “" + short(label) + "”." + connected,
    records: [record, ...listRecords], links: listLinks });
}

/** Columns a shape refers to that this table does not have (for warnings). */
export function missingColumns(shape: Shape, table: SourceTable): string[] {
  const index = headingIndex(table.headings);
  const templates = shape.records.flatMap(r => [r.label]).concat(shape.links.flatMap(l => [
    typeof l.from === "string" ? "" : l.from.ref, typeof l.to === "string" ? "" : l.to.ref]));
  return templates.filter(t => t && !templateResolves(t, index));
}
