import { parseGraphDocument, type GraphDocument, type GraphEdge, type GraphNode, type NodeType, type SourceOrigin } from "../schema";
import { normaliseIdentifier, type IdScheme } from "./identifiers";
import { couldBeEither, DATE_READ_AS, isoDate, readDate, tableDates, writtenDate, type TableDates } from "../dates";
import { readPolarity } from "../systems";
import { headingIndex, isTick, render, sentenceCase, normaliseHeading, splitNames, templateColumns, titleCaseName, type LinkTemplate, type RecordTemplate, type Shape } from "./shape";
import { isDate, isFigure, notARecord, type SourceTable } from "./tables";

/**
 * The one engine: tables + shapes → records and links, joined on identifiers
 * across files and with the map they are added to. It never joins on names;
 * matching names are returned for a person to decide.
 *
 * Rows are never lost quietly: two rows that share a name but say different
 * things are two records, and every row left out or combined is counted in
 * the table's report.
 */

export type UseMode = "records" | "fill";
export interface PlannedTable { table: SourceTable; shape: Shape; use: UseMode }

const TYPE_WORDS: Record<string, NodeType> = {
  organisation: "organisation", organization: "organisation", org: "organisation", company: "organisation", charity: "organisation",
  group: "organisation", network: "organisation", project: "project", programme: "project", program: "project", initiative: "project",
  grant: "project", funder: "funder", foundation: "funder", donor: "funder", trust: "funder", person: "person", people: "person",
  individual: "person", contact: "person", place: "place", location: "place", region: "place", area: "place", geography: "place",
  topic: "topic", theme: "topic", issue: "topic", methodology: "methodology", outcome: "outcome",
  factor: "outcome", variable: "outcome", stock: "outcome", impact: "outcome", result: "outcome", condition: "outcome"
};
export function typeFromWord(value: string, fallback: NodeType): NodeType {
  const w = value.toLowerCase().replace(/[^a-z ]/g, "").trim();
  return TYPE_WORDS[w] ?? TYPE_WORDS[w.replace(/s$/, "")] ?? TYPE_WORDS[w.split(" ").pop() ?? ""] ?? fallback;
}
const MOST_SAME_NAME = 12;
const HIDDEN = new Set(["false", "no", "0", "private", "internal"]);
const labelKey = (shapeId: string, type: NodeType, label: string) =>
  "label:" + shapeId + ":" + type + ":" + label.toLocaleLowerCase("en-GB").replace(/\s+/g, " ").trim();
const nameKey = (label: string) => label.toLocaleLowerCase("en-GB")
  .replace(/\b(the|ltd|limited|cic|cio|plc|llp|charitable incorporated organisation|community interest company)\b/g, "")
  .replace(/[^a-z0-9]+/g, " ").trim();

export function extractPostcode(text: string): string {
  const m = text.toUpperCase().match(/\b([A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/);
  return m ? m[1] + " " + m[2] : "";
}
const coordinate = (v: string, lo: number, hi: number) => {
  if (!/^[+-]?\d+(\.\d+)?$/.test(v.trim())) return null;
  const n = Number(v); return n >= lo && n <= hi ? n : null;
};

interface Draft {
  n: number; row: string; table: string; file: string; shape: Shape; template: RecordTemplate;
  label: string; type: NodeType; ids: string[]; local: string[]; key: string;
  description: string; region: string; tags: string[]; properties: Record<string, string>; fields?: Record<string, string>;
  latitude: number | null; longitude: number | null; postcode: string;
  receipt: SourceOrigin; primary: boolean; existingOnly: boolean;
  /** The row above named this record and this row goes on describing it. */
  continues?: boolean;
  /** The row's whole content, when the row is about this record and nothing else identifies it. */
  content?: string;
  grant?: { from: number; to: number; amount: string; currency: string; date: string; readAs: string; programme: string };
}
type Ref = { draft: number } | { ref: string; scheme?: IdScheme };
interface DraftLink { row: string; table: string; file: string; template: LinkTemplate; from: Ref; to: Ref; type: string;
  direction?: GraphEdge["direction"]; description: string; fields?: Record<string, string>; receipt: SourceOrigin; id: string }

export interface TableReport {
  table: string; shape: string; use: UseMode; rows: number; used: number;
  skipped: { reason: string; count: number }[];
  added: Partial<Record<NodeType, number>>; filledIn: number; links: number; unresolvedLinks: number;
  /** Rows identical to an earlier one; kept once, with every row as evidence. */
  exactRepeats: number;
  /** Rows combined because they share a registered number or the file's own ID. */
  sharedIdentifier: number;
  /** Rows whose main name was blank, so only the other names in them were used. */
  unnamedRows: number;
  /** Names on several rows with different details, kept as separate records (most repeated first). */
  repeatedNames: { label: string; records: number }[];
  /** Cells left out in the file and read as the same as the row above, by column. */
  sameAsAbove: { column: string; rows: number }[];
  /** Rows that go on describing the record named above them. */
  continued: number;
  /** How dates on this table's links were read, when some could be read two ways. */
  dates?: TableDates & { links: number };
}
export interface SameNameCandidate { a: string; b: string; label: string; aSource: string; bSource: string }
export interface SourceResult {
  graph: GraphDocument;
  tables: TableReport[];
  joins: { text: string; count: number }[];
  sameName: SameNameCandidate[];
  totals: { newRecords: number; filledIn: number; newLinks: number; alreadyPresent: number };
}

function fieldsFor(spec: RecordTemplate["fields"], headings: string[], row: string[]): Record<string, string> | undefined {
  if (!spec) return undefined;
  const out: Record<string, string> = {};
  const wanted = spec === "row" ? headings : spec;
  const index = headingIndex(headings);
  for (const h of wanted) {
    const i = spec === "row" ? headings.indexOf(h) : index.get(h.toLowerCase().replace(/[^a-z0-9]/g, ""));
    const v = i === undefined || i < 0 ? "" : (row[i] ?? "").trim();
    if (v) out[spec === "row" ? h : headings[i!]] = v;
  }
  return out;
}

/** £ and € say which currency they are; $ could be several. */
const signOf = (amount: string) => amount.includes("£") ? "GBP" : amount.includes("€") ? "EUR" : "";

/** Read every planned table and join the result into `base` (or a new map). */
export function applySources(plans: PlannedTable[], base: GraphDocument | null, title = "Imported data"): SourceResult {
  const drafts: Draft[] = [];
  const links: DraftLink[] = [];
  const continued: [number, number][] = [];
  const reports: TableReport[] = [];
  const rowsOf = new Map<string, { drafts: number[]; links: number[]; use: UseMode; report: TableReport }>();

  for (const plan of plans) {
    const { table, shape } = plan;
    const index = headingIndex(table.headings);
    const report: TableReport = { table: table.name, shape: shape.name, use: plan.use, rows: table.rows.length, used: 0,
      skipped: [], added: {}, filledIn: 0, links: 0, unresolvedLinks: 0, exactRepeats: 0, sharedIdentifier: 0, unnamedRows: 0, repeatedNames: [], continued: 0,
      sameAsAbove: table.headings.map((column, c) => ({ column, rows: table.carried?.filter(x => x.includes(c)).length ?? 0 })).filter(x => x.rows) };
    reports.push(report);
    const dates = tableDates(table);
    /** The date as Mossy reads it, kept beside the file's own words when those aren't already plain. */
    const readAs = (written: string): string => {
      const date = /^\d{4}(-|$)/.test(written) ? null : readDate(written, dates?.order);
      if (!date?.month) return "";
      if (dates && couldBeEither(written)) report.dates = { ...dates, links: (report.dates?.links ?? 0) + 1 };
      return isoDate(date);
    };
    const skip = (reason: string) => {
      const s = report.skipped.find(x => x.reason === reason);
      if (s) s.count++; else report.skipped.push({ reason, count: 1 });
    };
    const publicCol = index.get("public");
    // An organisation or project listed once per partner is one record with several
    // links: those links carry each row's details, so nothing is lost by naming it once.
    const linkedByRow = new Set(shape.links.filter(l => l.fields === "row").flatMap(l => [l.from, l.to]).filter(e => typeof e === "string"));
    const system: SourceOrigin["system"] = table.format;
    // Names this table gives its own rows, so a list of names is never cut in the wrong place.
    const knownNames = new Set<string>();
    if (shape.records.some(t => t.list)) for (const t of shape.records) if (t.fields === "row")
      for (const row of table.rows) knownNames.add(render(t.label, row, index).toLocaleLowerCase("en-GB").replace(/\s+/g, " "));
    /** The latest row's own record, for the rows beneath that leave its name out. */
    const latest = new Map<string, number>();
    table.rows.forEach((row, r) => {
      const filled = table.carried?.[r] ?? [];
      const recordNumber = table.recordNumbers?.[r] ?? table.firstRecordNumber + r;
      const rowKey = table.name + "\u0000" + recordNumber;
      if (publicCol !== undefined && HIDDEN.has((row[publicCol] ?? "").trim().toLowerCase())) { skip("Marked not public"); return; }
      for (const rule of shape.skip ?? []) {
        const v = render(rule.when, row, index);
        const hit = rule.equals ? rule.equals.some(e => e.toLowerCase() === v.toLowerCase())
          : rule.notEquals ? !!v && !rule.notEquals.some(e => e.toLowerCase() === v.toLowerCase()) : !!v;
        if (hit) { skip(rule.reason); return; }
      }
      const extra = notARecord(row, table.headings.length);
      if (extra) { skip(extra); return; }
      const receipt = (recordId: string): SourceOrigin => ({ system, recordId, fileName: table.file, recordNumber, shape: shape.name,
        ...(filled.length ? { carried: filled.map(c => table.headings[c]) } : {}) });
      const local = new Map<string, number>();
      const lists = new Map<string, number[]>();
      const made: number[] = [];
      let unnamed = false;
      for (const t of shape.records) {
        if (t.when && !render(t.when, row, index)) continue;
        const ticked = t.marks?.filter(h => isTick(row[index.get(normaliseHeading(h)) ?? -1] ?? ""));
        const rawLabel = ticked ? ticked.join(" | ") : render(t.label, row, index);
        if (!rawLabel) { if (t.fields === "row" || (t === shape.records[0] && t.when === undefined && shape.id.startsWith("suggested:") && !t.grant && !shape.records.some(x => x.fields === "row"))) unnamed = true; continue; }
        for (const oneName of ticked ?? (t.list ? splitNames(rawLabel, knownNames, t.list === "many") : [rawLabel])) {
        const label = t.labelCase === "title" ? titleCaseName(oneName) : oneName;
        const fallback = t.typeFallback ?? "other";
        const typeText = render(t.type, row, index);
        const mapped = t.typeMap ? Object.entries(t.typeMap).find(([k]) => k.toLowerCase() === typeText.toLowerCase())?.[1] : undefined;
        const type: NodeType = (["organisation", "project", "funder", "person", "place", "topic", "methodology", "outcome", "other"] as string[]).includes(t.type)
          ? t.type as NodeType : mapped ?? typeFromWord(typeText, fallback);
        const ids: string[] = [], locals: string[] = [];
        for (const idRule of t.identifiers ?? []) {
          const raw = render(idRule.value, row, index);
          if (!raw) continue;
          if (idRule.scheme === "local") { locals.push(raw); continue; }
          const id = normaliseIdentifier(raw, idRule.scheme);
          if (id && !ids.includes(id)) ids.push(id);
        }
        const tags: string[] = [];
        for (const tagRule of t.tags ?? []) {
          const v = render(tagRule.value, row, index);
          if (!v) continue;
          for (let tag of tagRule.split ? v.split(tagRule.split) : [v]) {
            tag = tag.trim();
            if (tagRule.strip === "sic") tag = tag.replace(/^\d{4,5}\s*-\s*/, "");
            if (tagRule.case === "sentence") tag = sentenceCase(tag);
            if (tag && !tags.includes(tag) && tag.length <= 80) tags.push(tag);
          }
        }
        const properties: Record<string, string> = {};
        for (const [name, tpl] of Object.entries(t.properties ?? {})) { const v = render(tpl, row, index); if (v) properties[name] = v; }
        const pc = extractPostcode(render(t.place?.postcode, row, index)) || extractPostcode(render(t.place?.address, row, index));
        const n = drafts.length;
        const fields = fieldsFor(t.fields, table.headings, row);
        const namedOnce = !t.grant && linkedByRow.has(t.key) && type !== "person" && type !== "other";
        const ownRow = t.fields === "row" && !t.existingOnly && plan.use === "records" && !ids.length && !locals.length && !namedOnce;
        drafts.push({ n, row: rowKey, table: table.name, file: table.file, shape, template: t, label, type, ids, local: locals,
          key: labelKey(shape.id, type, label), description: render(t.description, row, index), region: render(t.region, row, index),
          tags, properties, fields, ...(ownRow ? { content: JSON.stringify(fields) } : {}),
          latitude: coordinate(render(t.place?.latitude, row, index), -90, 90),
          longitude: coordinate(render(t.place?.longitude, row, index), -180, 180),
          postcode: pc, receipt: receipt(t.key + ":" + (ids[0] ?? locals[0] ?? label)),
          primary: t.fields !== undefined, existingOnly: !!t.existingOnly });
        if (t.fields === "row" && !t.grant && !t.list && /^\{[^{}]+\}$/.test(t.label)) {
          const from = templateColumns(t.label).map(c => index.get(normaliseHeading(c))).find(c => c !== undefined && (row[c] ?? "").trim());
          const above = latest.get(t.key);
          // A date or a figure is not a name: rows under one date are still separate rows.
          if (above !== undefined && from !== undefined && filled.includes(from) && drafts[above].label === label && !ids.length && !locals.length &&
            !isDate(label) && !isFigure(label)) { drafts[n].continues = true; continued.push([above, n]); if (!namedOnce) report.continued++; }
          latest.set(t.key, n);
        }
        if (t.list || ticked) lists.set(t.key, [...(lists.get(t.key) ?? []), n]); else local.set(t.key, n);
        made.push(n);
        }
      }
      for (const n of made) {
        const g = drafts[n].template.grant;
        if (!g) continue;
        const from = local.get(g.from), to = local.get(g.to);
        if (from === undefined || to === undefined) continue;
        drafts[n].grant = { from, to, amount: render(g.amount, row, index), currency: render(g.currency, row, index) || signOf(render(g.amount, row, index)),
          date: render(g.date, row, index), readAs: readAs(render(g.date, row, index)), programme: render(g.programme, row, index) };
      }
      const madeLinks: number[] = [];
      shape.links.forEach((l, li) => {
        if (l.when && !render(l.when, row, index)) return;
        const end = (e: LinkTemplate["from"]): Ref | null => {
          if (typeof e === "string") { const d = local.get(e); return d === undefined ? null : { draft: d }; }
          const ref = render(e.ref, row, index);
          return ref ? { ref, scheme: e.scheme } : null;
        };
        const type = render(l.type, row, index) || (l.type.includes("{") ? "connected" : l.type);
        const from = end(l.from), toRaw = typeof l.to === "string" ? null : render(l.to.ref, row, index);
        // "To" may list several targets separated by "|", as Kumu allows.
        const tos: (Ref | null)[] = toRaw !== null && typeof l.to !== "string"
          ? toRaw.split("|").map(s => s.trim()).filter(Boolean).map(ref => ({ ref, scheme: (l.to as { scheme?: IdScheme }).scheme }))
          : typeof l.to === "string" && lists.has(l.to) ? lists.get(l.to)!.map(draft => ({ draft })) : [end(l.to)];
        if (!from || !type) return;
        const dir = l.direction ? render(l.direction, row, index).toLowerCase() || l.direction : "";
        tos.forEach((to, ti) => {
          if (!to) return;
          madeLinks.push(links.length);
          links.push({ row: rowKey, table: table.name, file: table.file, template: l, from, to, type,
            direction: (["directed", "undirected", "mutual"] as const).find(d => d === dir),
            description: render(l.description, row, index),
            fields: (() => {
              const f = { ...(fieldsFor(l.fields, table.headings, row) ?? {}) };
              for (const [k, tpl] of Object.entries(l.properties ?? {})) { const v = render(tpl, row, index); if (v) f[k] = v; }
              const sign = readPolarity(render(l.polarity, row, index));
              if (sign) f.Polarity = sign;
              // A link from a tick keeps the tick itself as its evidence.
              const mark = to && "draft" in to && drafts[to.draft].template.marks ? drafts[to.draft].label : "";
              if (mark) f[mark] = (row[index.get(normaliseHeading(mark))!] ?? "").trim();
              const when = readAs(writtenDate(f));
              if (when) f[DATE_READ_AS] = when;
              return Object.keys(f).length ? f : undefined;
            })(),
            receipt: receipt("link:" + (li + 1) + ":" + (ti + 1)),
            id: "src:" + shape.id + ":" + encodeURIComponent(table.file) + ":" + recordNumber + ":" + li + ":" + ti });
        });
      });
      // A plain list has no link to hold its date, so the record does.
      if (!madeLinks.some(l => writtenDate(links[l].fields ?? {}))) for (const n of made) {
        const d = drafts[n];
        if (d.template.fields !== "row" || d.grant || d.template.list) continue;
        const when = readAs(writtenDate(d.fields ?? {}));
        if (when) d.properties[DATE_READ_AS] = when;
      }
      if (!made.length && !madeLinks.length) {
        const nameColumn = templateColumns((shape.records.find(t => t.fields === "row") ?? shape.records[0])?.label).find(c => index.has(normaliseHeading(c)));
        skip(row.every(c => !c.trim()) ? "Blank row" : unnamed && nameColumn ? "No name in the “" + nameColumn + "” column"
          : !shape.records.length ? "A name is missing at one end of the link" : "Nothing in this row could be named");
        return;
      }
      if (unnamed) report.unnamedRows++;
      rowsOf.set(rowKey, { drafts: made, links: madeLinks, use: plan.use, report });
    });
  }

  /* ---- Identity ----
   * Drafts are one record when they share a registered identifier, or a file's
   * own ID and name (two files may both number their rows 1, 2, 3), or are the
   * same row repeated. A record a row only mentions, such as a funder, is one
   * record per name within a shape. */
  const parent = drafts.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const union = (a: number, b: number) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb); };
  const byKey = new Map<string, number>();
  const join = (key: string, n: number) => { const seen = byKey.get(key); if (seen === undefined) byKey.set(key, n); else union(seen, n); };
  const nameOf = (label: string) => label.toLocaleLowerCase("en-GB");
  const ownRows = new Map<string, Set<number>>();
  for (const d of drafts) {
    for (const id of d.ids) join("id:" + id, d.n);
    for (const l of d.local) join("local:" + l + "\u0000" + nameOf(d.label), d.n);
    if (d.ids.length || d.local.length) continue;
    if (d.content === undefined) join(d.key, d.n);
    else {
      join(d.key + "\u0000" + d.content, d.n);
      const rows = ownRows.get(d.key) ?? new Set();
      ownRows.set(d.key, rows.add(find(d.n)));
    }
  }
  for (const [above, n] of continued) union(above, n);
  // A name mentioned elsewhere in the table means the row about it, when there is exactly one.
  for (const [key, rows] of ownRows) {
    const mentionedAt = byKey.get(key), roots = new Set([...rows].map(find));
    if (mentionedAt !== undefined && roots.size === 1) union(mentionedAt, [...roots][0]);
  }
  // The same for a name in a list, whatever type or ID that row gives it.
  const listed = drafts.filter(d => d.template.list || d.template.marks);
  if (listed.length) {
    const about = (d: Draft) => d.table + "\u0000" + nameOf(d.label).replace(/\s+/g, " ");
    const rows = new Map<string, Set<number>>();
    for (const d of drafts) if (d.template.fields === "row") rows.set(about(d), (rows.get(about(d)) ?? new Set()).add(find(d.n)));
    for (const d of listed) { const hit = rows.get(about(d)); if (hit?.size === 1) union(d.n, [...hit][0]); }
  }
  const localRoots = new Map<string, Set<number>>();
  for (const d of drafts) for (const l of d.local) for (const k of [l, d.file + "\u0000" + l]) localRoots.set(k, (localRoots.get(k) ?? new Set()).add(find(d.n)));

  /* ---- Records already in the map ----
   * Found by registered identifier; or, when the same shape is imported again,
   * by the file's own ID, by the same row content, or by an unambiguous name.
   * A shape suggested for one file says nothing about another file, so its
   * rows only match records that came from a file of that name. */
  const existing = base?.nodes ?? [];
  const existingById = new Map(existing.map(n => [n.id, n]));
  const existingKey = new Map<string, GraphNode>();
  const existingNamed = new Map<string, Set<GraphNode>>();
  for (const node of existing) {
    for (const id of node.identifiers ?? []) existingKey.set("id:" + id, node);
    if (node.id.startsWith("id:")) existingKey.set("id:" + node.id.slice(3), node);
    for (const r of [node.origin, ...(node.receipts ?? [])]) if (r?.shape) {
      const k = r.shape + ":" + nameOf(node.label);
      existingNamed.set(k, (existingNamed.get(k) ?? new Set()).add(node));
    }
  }
  const groupExisting = new Map<number, GraphNode>();
  const claimed = new Set<string>();
  const claim = (root: number, node: GraphNode) => { groupExisting.set(root, node); claimed.add(node.id); };
  for (const d of drafts) {
    const root = find(d.n);
    if (groupExisting.has(root)) continue;
    const hit = d.ids.map(i => existingKey.get("id:" + i)).find(Boolean);
    if (hit) claim(root, hit);
  }
  const receiptsOf = (node: GraphNode) => [node.origin, ...(node.receipts ?? [])];
  const byName = new Map<string, Map<number, Draft>>();
  for (const d of drafts) {
    const root = find(d.n);
    if (d.ids.length || groupExisting.has(root)) continue;
    const k = d.shape.name + ":" + nameOf(d.label);
    const groups = byName.get(k) ?? new Map<number, Draft>();
    if (!groups.has(root) || (d.primary && !groups.get(root)!.primary)) groups.set(root, d);
    byName.set(k, groups);
  }
  for (const [k, groups] of byName) {
    const candidates = existingNamed.get(k);
    if (!candidates) continue;
    const mayBe = (d: Draft, n: GraphNode) => !claimed.has(n.id) &&
      (!d.shape.id.startsWith("suggested:") || (d.content === undefined && !d.local.length) || receiptsOf(n).some(r => r?.fileName === d.file));
    const allowed = (d: Draft) => [...candidates].filter(n => mayBe(d, n));
    // Thousands of rows can share a name, so records are looked up by a value they hold rather than one by one.
    const contents = (n: GraphNode) => [n.properties ?? {}, ...receiptsOf(n).map(r => r?.fields ?? {})] as Record<string, unknown>[];
    const holding = new Map<string, Set<GraphNode>>();
    const pair = (field: string, value: unknown) => field + "\u0000" + String(value ?? "");
    for (const n of candidates) for (const have of contents(n)) for (const [f, v] of Object.entries(have)) {
      const k = pair(f, v), set = holding.get(k);
      if (set) set.add(n); else holding.set(k, new Set([n]));
    }
    const sameContent = (d: Draft): GraphNode | undefined => {
      if (!d.fields) return undefined;
      const wanted = Object.entries(d.fields);
      // A blank matches a record without that field, so it can't narrow the search.
      let fewest: Set<GraphNode> = candidates;
      for (const [f, v] of wanted) if (v) { const set = holding.get(pair(f, v)); if (!set) return undefined; if (set.size < fewest.size) fewest = set; }
      for (const n of fewest) if (mayBe(d, n) && contents(n).some(have => wanted.every(([f, v]) => String(have[f] ?? "") === v))) return n;
      return undefined;
    };
    const size = (d: Draft) => Object.keys(d.fields ?? {}).length;
    // Rows with the most detail choose first, so a sparse row cannot take a fuller row's record.
    const waiting = [...groups].sort((x, y) => size(y[1]) - size(x[1]));
    const unmatched: [number, Draft][] = [];
    for (const [root, d] of waiting) {
      // The same part played before (a row's own ID, or "funder: Riverside" as against "recipient: Riverside").
      const same = (d.content === undefined ? allowed(d).find(n => receiptsOf(n).some(r => r?.shape === d.shape.name && r.recordId === d.receipt.recordId)) : undefined) ??
        sameContent(d);
      if (same) claim(root, same); else unmatched.push([root, d]);
    }
    if (groups.size === 1 && candidates.size === 1 && unmatched.length === 1) {
      const [root, d] = unmatched[0], [only] = allowed(d);
      if (only) claim(root, only);
    }
  }
  const members = new Map<number, Draft[]>();
  for (const d of drafts) { const r = find(d.n), m = members.get(r); if (m) m.push(d); else members.set(r, [d]); }

  /* ---- Resolve link endpoints ---- */
  const push = <T>(map: Map<string, T[]>, key: string, value: T) => { const list = map.get(key); if (list) list.push(value); else map.set(key, [value]); };
  const batchLabel = new Map<string, number[]>();
  const fileLabel = new Map<string, number[]>();
  for (const [root, ds] of members) {
    for (const lab of new Set(ds.map(d => d.label.toLocaleLowerCase("en-GB")))) push(batchLabel, lab, root);
    for (const k of new Set(ds.map(d => d.file + "\u0000" + d.label.toLocaleLowerCase("en-GB")))) push(fileLabel, k, root);
  }
  const existingLabel = new Map<string, GraphNode[]>();
  for (const node of existing) { const k = node.label.toLocaleLowerCase("en-GB"); existingLabel.set(k, [...(existingLabel.get(k) ?? []), node]); }
  type End = { root: number } | { node: GraphNode } | null;
  const resolve = (ref: Ref, file?: string): End => {
    if ("draft" in ref) return { root: find(ref.draft) };
    if (ref.scheme && ref.scheme !== "local") {
      const id = normaliseIdentifier(ref.ref, ref.scheme);
      if (!id) return null;
      const d = byKey.get("id:" + id);
      if (d !== undefined) return { root: find(d) };
      const e = existingKey.get("id:" + id);
      return e ? { node: e } : null;
    }
    // An ID means a record in the same file first. One used for different things is ambiguous.
    for (const k of [...(file ? [file + "\u0000" + ref.ref] : []), ref.ref]) {
      const hits = localRoots.get(k);
      if (hits?.size === 1) return { root: [...hits][0] };
      if (hits) return null;
    }
    const lab = ref.ref.toLocaleLowerCase("en-GB");
    // A name in a links table means a record from the same file first (Kumu's
    // Connections sheet names its own Elements), then anywhere in this batch.
    const same = file ? fileLabel.get(file + "\u0000" + lab) ?? [] : [];
    if (same.length === 1) return { root: same[0] };
    const roots = batchLabel.get(lab) ?? [];
    if (roots.length === 1) return { root: roots[0] };
    if (roots.length > 1) return null;
    const nodes = existingLabel.get(lab) ?? [];
    return nodes.length === 1 ? { node: nodes[0] } : null;
  };

  /* ---- Fill-in: keep rows about a record already in the map, or added from another file ---- */
  const keepRow = new Map<string, boolean>();
  const fromRecordsTable = new Set<number>();
  for (const info of rowsOf.values()) if (info.use === "records") for (const n of info.drafts) fromRecordsTable.add(find(n));
  const known = (root: number) => groupExisting.has(root) || fromRecordsTable.has(root);
  const NOT_ABOUT = "Not about a record you already have";
  for (const [rowKey, info] of rowsOf) {
    if (info.use === "records") { keepRow.set(rowKey, true); continue; }
    const touches = info.drafts.some(n => known(find(n))) ||
      info.links.some(li => [links[li].from, links[li].to].some(ref => {
        const e = resolve(ref, links[li].file);
        return !!e && ("node" in e || known(e.root));
      }));
    keepRow.set(rowKey, touches);
    if (!touches) {
      const s = info.report.skipped.find(x => x.reason === NOT_ABOUT);
      if (s) s.count++; else info.report.skipped.push({ reason: NOT_ABOUT, count: 1 });
    }
  }
  const liveGroup = new Map<number, boolean>();
  for (const [root, ds] of members) {
    const kept = ds.filter(d => keepRow.get(d.row));
    // A record only some rows "fill in" must already exist, here or in another table of this batch.
    const alive = kept.length > 0 && (groupExisting.has(root) || kept.some(d => !d.existingOnly));
    liveGroup.set(root, alive);
  }

  /* ---- Build nodes ---- */
  const nodes = new Map<string, GraphNode>(existing.map(n => [n.id, { ...n, tags: [...n.tags],
    properties: n.properties ? { ...n.properties } : undefined, receipts: n.receipts ? [...n.receipts] : undefined,
    identifiers: n.identifiers ? [...n.identifiers] : undefined }]));
  const nodeOf = new Map<number, string>();
  const usedIds = new Set(nodes.keys());
  const copies = new Map<string, number>();
  const freeId = (wanted: string) => {
    let id = wanted, n = copies.get(wanted) ?? 1;
    while (usedIds.has(id)) id = wanted + "~" + ++n;
    copies.set(wanted, n); usedIds.add(id);
    return id;
  };
  let newRecords = 0, filledIn = 0;
  const filledNodes = new Set<string>();
  for (const [root, ds] of members) {
    if (!liveGroup.get(root)) continue;
    // The row about a record speaks before a list that only names it.
    const kept = ds.filter(d => keepRow.get(d.row)).sort((a, b) => Number(!!(a.template.list || a.template.marks)) - Number(!!(b.template.list || b.template.marks)));
    const hit = groupExisting.get(root), severalRows = kept.some(d => d.continues);
    let node: GraphNode;
    if (hit) node = nodes.get(hit.id)!;
    else {
      const first = kept.find(d => !d.existingOnly) ?? kept[0];
      const ids = [...new Set(kept.flatMap(d => d.ids))];
      const id = freeId(ids.length ? "id:" + ids[0] : first.local.length ? "src:" + first.shape.id + ":" + first.local[0] : first.key.replace(/^label:/, "src:"));
      node = { id, label: first.label, type: first.type, tags: [] };
      nodes.set(id, node);
      newRecords++;
      const report = rowsOf.get(first.row)?.report;
      if (report) report.added[first.type] = (report.added[first.type] ?? 0) + 1;
    }
    nodeOf.set(root, node.id);
    const sawReceipt = new Set<string>();
    for (const d of kept) {
      // Type: a funder or project reading is more specific than a generic organisation.
      if (node.type === "organisation" && d.type === "funder") node.type = "funder";
      // A name written in capitals gives way to the same name written normally.
      if (!/[a-z]/.test(node.label) && /[a-z]/.test(d.label) && node.label.toLowerCase() === d.label.toLowerCase()) node.label = d.label;
      if (!node.description && d.description) node.description = d.description;
      if (!node.region && d.region) node.region = d.region;
      for (const t of d.tags) if (!node.tags.includes(t)) node.tags.push(t);
      const ids = new Set(node.identifiers ?? []);
      for (const i of d.ids) ids.add(i);
      if (ids.size) node.identifiers = [...ids];
      const props = { ...(node.properties ?? {}) };
      const isNewNode = !hit && !node.origin;
      if (d.fields && (isNewNode || !node.properties)) Object.assign(props, d.fields);
      // One record described over several rows shows what each of them says.
      else if (d.fields && d.continues && !hit) for (const [k, v] of Object.entries(d.fields)) {
        const prev = props[k];
        if (prev === undefined) props[k] = v;
        else if (typeof prev === "string" && !/post ?code|latitude|longitude/i.test(k) && !prev.split("; ").includes(v)) props[k] = prev + "; " + v;
      }
      for (const [k, v] of Object.entries(d.properties)) {
        const prev = props[k];
        if (prev === undefined || prev === "") props[k] = v;
        else if (typeof prev === "string" && !prev.split("; ").includes(v)) props[k] = prev + "; " + v;
      }
      if (d.latitude !== null && d.longitude !== null && props.Latitude === undefined && props["Atlas location"] === undefined) {
        props.Latitude = String(d.latitude); props.Longitude = String(d.longitude);
      }
      if (d.postcode && !props.Postcode) props.Postcode = d.postcode;
      node.properties = props;
      // One receipt per row the record is about; one per shape for rows that only name it.
      const key = d.primary ? d.row : d.shape.id + ":" + d.table;
      if (!sawReceipt.has(key)) {
        sawReceipt.add(key);
        const r: SourceOrigin = { ...d.receipt, ...(d.fields && (severalRows || !(isNewNode && !node.origin)) ? { fields: d.fields } : {}) };
        if (!node.origin) node.origin = { ...d.receipt };
        const receipts = node.receipts ?? [];
        if (!receipts.some(x => x.fileName === r.fileName && x.recordNumber === r.recordNumber && x.recordId === r.recordId)) receipts.push(r);
        node.receipts = receipts;
      }
      if (hit && !filledNodes.has(node.id)) {
        filledNodes.add(node.id); filledIn++;
        const report = rowsOf.get(d.row)?.report;
        if (report) report.filledIn++;
      }
    }
  }

  /* ---- Grants: funder → grant → recipient, in the form the Funding lens reads ---- */
  const edges = new Map<string, GraphEdge>((base?.edges ?? []).map(e => [e.id, e]));
  let newLinks = 0, alreadyPresent = 0;
  const addEdge = (e: GraphEdge, report?: TableReport) => {
    if (edges.has(e.id)) { alreadyPresent++; return; }
    edges.set(e.id, e); newLinks++;
    if (report) report.links++;
  };
  for (const d of drafts) {
    if (!d.grant || !keepRow.get(d.row) || !liveGroup.get(find(d.n))) continue;
    const grantId = nodeOf.get(find(d.n)), funderId = nodeOf.get(find(d.grant.from)), recipientId = nodeOf.get(find(d.grant.to));
    if (!grantId || !funderId || !recipientId) continue;
    const grant = nodes.get(grantId)!;
    const amount = Number(d.grant.amount.replace(/[£$€,\s]/g, ""));
    grant.properties = { ...(grant.properties ?? {}), mosslineFundingGrant: true, funderId, recipientId,
      ...(d.grant.amount && Number.isFinite(amount) ? { amountAwarded: amount } : {}),
      ...(d.grant.currency ? { currency: d.grant.currency } : {}), ...(d.grant.date ? { awardDate: d.grant.readAs || d.grant.date } : {}),
      ...(d.grant.programme ? { programme: d.grant.programme } : {}) };
    const awarded = { ...(d.grant.date ? { "Award Date": d.grant.date } : {}), ...(d.grant.readAs ? { [DATE_READ_AS]: d.grant.readAs } : {}) };
    const dated = { ...awarded, ...(d.grant.amount ? { "Amount Awarded": d.grant.amount } : {}),
      ...(d.grant.currency ? { Currency: d.grant.currency } : {}) };
    const report = rowsOf.get(d.row)?.report;
    addEdge({ id: "grant:" + grantId + ":awarded", source: funderId, target: grantId, type: "awarded", direction: "directed",
      origin: { ...d.receipt, recordId: "grant:" + d.receipt.recordId }, properties: dated }, report);
    addEdge({ id: "grant:" + grantId + ":awarded-to", source: grantId, target: recipientId, type: "awarded to", direction: "directed",
      origin: { ...d.receipt, recordId: "grant:" + d.receipt.recordId }, properties: awarded }, report);
  }

  /* ---- Links ----
   * A links-only source is meaningful in its own right. Where there are no
   * richer records at all, names written at each end become minimal,
   * source-mentioned endpoints. Their identity/type is NOT verified.
   *
   * Do not do this when a real record table or base graph is present:
   * unresolved names could be ambiguous and must still be reviewed.
   */
  const bareLinkTables = new Set(plans.filter(p=>p.use==="records" && p.shape.records.length===0 &&
    p.shape.links.length>0).map(p=>p.table.name));
  const canMentionEndpoints = drafts.length===0 && existing.length===0;
  const mentioned = new Map<string,string>();
  for (const l of links) {
    if (!keepRow.get(l.row)) continue;
    const report = rowsOf.get(l.row)?.report;
    const end = (ref: Ref):string|null => {
      const e = resolve(ref, l.file);
      if(e){
        if ("node" in e) return e.node.id;
        return liveGroup.get(e.root) ? nodeOf.get(e.root) ?? null : null;
      }
      if(!canMentionEndpoints || !bareLinkTables.has(l.table) || !("ref" in ref) ||
        (ref.scheme && ref.scheme!=="local"))return null;
      const label=ref.ref.trim();
      if(!label)return null;
      // Identity is scoped to this source table, not globally guessed by name.
      const key=l.table+"\u0000"+label.toLocaleLowerCase("en-GB");
      let id=mentioned.get(key);
      const receipt:SourceOrigin={...l.receipt,recordId:"mentioned:"+label};
      if(!id){
        id="src:mentioned:"+encodeURIComponent(l.table)+":"+encodeURIComponent(label.toLocaleLowerCase("en-GB"));
        while(usedIds.has(id))id+="'";
        usedIds.add(id);mentioned.set(key,id);
        nodes.set(id,{id,label,type:"other",tags:[],origin:receipt,receipts:[receipt]});
        newRecords++;
        if(report)report.added.other=(report.added.other??0)+1;
      }else{
        const node=nodes.get(id)!;
        if(!node.receipts?.some(x=>x.fileName===receipt.fileName&&x.recordNumber===receipt.recordNumber))
          node.receipts=[...(node.receipts??[]),receipt];
      }
      return id;
    };
    const source = end(l.from), target = end(l.to);
    if (!source || !target) { if (report) report.unresolvedLinks++; continue; }
    // The diagonal of a who-knows-whom grid ticks each name against itself.
    if (source === target && "draft" in l.to && drafts[l.to.draft].template.marks) continue;
    addEdge({ id: l.id, source, target, type: l.type, ...(l.direction ? { direction: l.direction } : {}),
      ...(l.description ? { description: l.description } : {}), origin: l.receipt, ...(l.fields ? { properties: l.fields } : {}) }, report);
  }
  for (const r of reports) r.used = [...rowsOf.entries()].filter(([k, v]) => v.report === r && keepRow.get(k)).length;

  /* ---- Rows that became part of another row's record, and names kept apart ---- */
  const apart = new Map<TableReport, Map<string, { label: string; records: number }>>();
  for (const [root, ds] of members) {
    if (!liveGroup.get(root)) continue;
    const rows = new Map<TableReport, Draft[]>();
    for (const d of ds) {
      const info = rowsOf.get(d.row);
      if (!info || info.use !== "records" || d.template.fields !== "row" || d.template.existingOnly || !keepRow.get(d.row)) continue;
      const list = rows.get(info.report); if (list) list.push(d); else rows.set(info.report, [d]);
    }
    for (const [report, list] of rows) {
      const seen = new Set<string>();
      for (const d of list) {
        const content = JSON.stringify(d.fields);
        if (seen.has(content)) report.exactRepeats++;
        else if (seen.size && (d.ids.length || d.local.length)) report.sharedIdentifier++;
        seen.add(content);
      }
      const names = apart.get(report) ?? new Map<string, { label: string; records: number }>();
      apart.set(report, names);
      const k = nameOf(list[0].label), entry = names.get(k);
      if (entry) entry.records++; else names.set(k, { label: list[0].label, records: 1 });
    }
  }
  for (const [report, names] of apart) report.repeatedNames = [...names.values()].filter(x => x.records > 1)
    .sort((a, b) => b.records - a.records).slice(0, 5);

  /* ---- Joins across files, and with the map ---- */
  const joinCounts = new Map<string, number>();
  for (const [root, ds] of members) {
    if (!liveGroup.get(root)) continue;
    const tables = [...new Set(ds.filter(d => keepRow.get(d.row)).map(d => d.table))];
    if (groupExisting.has(root)) for (const t of tables) joinCounts.set(t + "\u0000map", (joinCounts.get(t + "\u0000map") ?? 0) + 1);
    for (let i = 0; i < tables.length; i++) for (let j = i + 1; j < tables.length; j++) {
      const k = tables[i] + "\u0000" + tables[j];
      joinCounts.set(k, (joinCounts.get(k) ?? 0) + 1);
    }
  }
  const joins = [...joinCounts].map(([k, count]) => {
    const [a, b] = k.split("\u0000");
    return { text: b === "map" ? a + " ↔ records already in this map" : a + " ↔ " + b, count };
  }).sort((x, y) => y.count - x.count);

  /* ---- Same name, no shared identifier: listed, never merged ---- */
  const sameName: SameNameCandidate[] = [];
  const created = [...nodeOf.values()].filter(id => !existingById.has(id));
  const named = new Map<string, GraphNode[]>();
  for (const node of nodes.values()) {
    // People are left out: two people sharing a name is common and not a lead.
    if (node.type === "person") continue;
    const k = nameKey(node.label);
    // A date or a number is not a name.
    if (k.length < 4 || !/[a-z]/.test(k)) continue;
    push(named, k, node);
  }
  const createdSet = new Set(created);
  const rowOf = (n: GraphNode) => n.origin?.fileName ? n.origin.fileName + (n.origin.recordNumber ? " row " + n.origin.recordNumber : "") : "this map";
  for (const group of named.values()) {
    // A label on dozens of rows is a repeated heading or category, not a duplicate; the table's report says so.
    if (group.length < 2 || group.length > MOST_SAME_NAME || !group.some(n => createdSet.has(n.id))) continue;
    for (let i = 0; i < group.length && sameName.length < 200; i++) for (let j = i + 1; j < group.length; j++) {
      const a = group[i], b = group[j];
      if (!createdSet.has(a.id) && !createdSet.has(b.id)) continue;
      const share = (a.identifiers ?? []).some(x => (b.identifiers ?? []).includes(x));
      const conflict = (a.identifiers ?? []).some(x => x.startsWith("GB-")) && (b.identifiers ?? []).some(x => x.startsWith("GB-"));
      if (share || conflict) continue;
      sameName.push({ a: a.id, b: b.id, label: b.label, aSource: rowOf(a), bSource: rowOf(b) });
    }
  }

  const graph = parseGraphDocument({ version: 1, title: base?.title ?? title, description: base?.description ?? "",
    nodes: [...nodes.values()], edges: [...edges.values()] });
  return { graph, tables: reports, joins, sameName, totals: { newRecords, filledIn, newLinks, alreadyPresent } };
}
