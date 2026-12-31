import { junctionGroups } from "./analysis";
import { recordedDate } from "./dates";
import { fundingFlows, type FundingFlow } from "./field-atlas";
import type { GraphDocument, GraphEdge, GraphNode } from "./schema";

/**
 * What is particular to this data: who the money went to, what joins groups,
 * when most of it happened. Each is a sum or a count over recorded rows, and
 * is left out when the data is too thin or nothing is clearly ahead. They say
 * what the files hold, never why, and never that a record is important.
 */
export interface StandOut { id: "spending" | "funding" | "bridge" | "time" | "connections" | "themes"; heading: string; detail: string; recordId?: string; name?: string }

const count = (n: number, one: string, many = one + "s") => n.toLocaleString("en-GB") + " " + (n === 1 ? one : many);
const SPENDING = "Spending", TOGETHER = "listed together in source";
/** Words files use where a name was left out, or for many payees at once. */
const NOT_ONE = /^\W*(redacted|withheld|anonymi[sz]ed|personal data|name removed|various|sundry|sundries|multiple|unknown|not known|n\/?a|none|tbc|cash|other|others)\b/i;

/** A money cell as a number, or null when it can't be read with certainty. */
export function moneyIn(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  let v = value.trim().replace(/^(GBP|EUR|USD)\s*|\s*(GBP|EUR|USD)$/i, "").replace(/\s+/g, "");
  const minus = /^\(.*\)$/.test(v) || /^[£$€]?-|-$/.test(v);
  v = v.replace(/^\(|\)$/g, "").replace(/^-?[£$€]?-?|-$/g, "");
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(v)) return null;
  const n = Number(v.replace(/,/g, ""));
  return minus ? -n : n;
}
const currencyIn = (text: string) => /£|\bGBP\b/i.test(text) ? "GBP" : /€|\bEUR\b/i.test(text) ? "EUR" : /\$|\bUSD\b/i.test(text) ? "USD" : "";
function money(n: number, currency: string): string {
  const digits = Math.abs(n) >= 1000 || Math.abs(n - Math.round(n)) < 0.005 ? 0 : 2;
  const form = { minimumFractionDigits: digits, maximumFractionDigits: digits };
  try { return new Intl.NumberFormat("en-GB", currency ? { style: "currency", currency, currencyDisplay: "narrowSymbol", ...form } : form).format(n); }
  catch { return currency + " " + new Intl.NumberFormat("en-GB", form).format(n); }
}
function share(part: number, whole: number): string {
  const p = part / whole * 100;
  return p < 1 ? "under 1%" : p > 99 && part < whole ? "over 99%" : Math.round(p) + "%";
}

interface Amount { who: string; amount: number }
/** The largest total and what it is part of, or null when two share it. */
function largest(amounts: Amount[], skip: (id: string) => boolean) {
  const totals = new Map<string, { total: number; rows: number }>();
  for (const a of amounts) { const t = totals.get(a.who) ?? { total: 0, rows: 0 }; t.total += a.amount; t.rows++; totals.set(a.who, t); }
  const order = [...totals].sort((a, b) => b[1].total - a[1].total);
  const named = order.filter(([id]) => !skip(id));
  // A sliver of the whole is only the front of a crowd.
  const all = amounts.reduce((s, a) => s + a.amount, 0);
  if (named.length < 2 || named[0][1].total <= 0 || named[0][1].total < all * 0.02 || named[0][1].total - named[1][1].total < 0.005) return null;
  return { id: named[0][0], ...named[0][1], larger: order.slice(0, order.indexOf(named[0])).map(([id]) => id),
    all, minus: amounts.filter(a => a.amount < 0).length };
}
const partOf = (top: NonNullable<ReturnType<typeof largest>>, currency: string) =>
  money(top.total, currency) + (top.minus || top.all <= 0 ? "" : " of " + money(top.all, currency) + " (" + share(top.total, top.all) + ")");

/** The column that says what was paid. A figure with tax in it comes before one without. */
function amountColumn(rows: GraphNode[]): string | null {
  const headings = new Set(rows.slice(0, 200).flatMap(n => Object.keys(n.properties ?? {})));
  const rank = (h: string) => {
    if (/\b(running|cumulative|balance|budget|forecast|number|no|ref|reference|id|code|count|qty|quantity|unit|each|date|by|to|method|type|status)\b/i.test(h)) return 0;
    if (/\bgross\b|\binc[a-z.]*\s+(vat|tax)\b/i.test(h)) return 6;
    if (/\bnet\b|\bex[a-z.]*\s+(vat|tax)\b/i.test(h)) return 1;
    if (/\b(vat|tax)\b/i.test(h)) return 0;
    if (/\btotal\b/i.test(h)) return 5;
    if (/\b(amount|paid|payment|spend|debit)\b/i.test(h)) return 4;
    if (/\b(value|cost|price)\b/i.test(h)) return 3;
    return /£|\bGBP\b/i.test(h) ? 2 : 0;
  };
  return [...headings].map(h => ({ h, rank: rank(h) })).filter(({ h, rank }) => {
    if (!rank) return false;
    const cells = rows.map(n => n.properties?.[h]).filter(v => v !== undefined && String(v).trim());
    return cells.length * 2 > rows.length && cells.filter(v => moneyIn(v) !== null).length * 2 > cells.length;
  }).sort((a, b) => b.rank - a.rank)[0]?.h ?? null;
}

function spendingStandOut(byId: Map<string, GraphNode>, paid: GraphEdge[]): StandOut | null {
  // Files are read one by one: "Gross" in one and "Net" in another must not be added together.
  const files = new Map<string, GraphEdge[]>();
  for (const e of paid) { const f = e.origin?.fileName ?? ""; const list = files.get(f); if (list) list.push(e); else files.set(f, [e]); }
  const byColumn = new Map<string, GraphEdge[]>();
  for (const list of files.values()) {
    const column = amountColumn(list.map(e => byId.get(e.source)!));
    if (column) byColumn.set(column, [...(byColumn.get(column) ?? []), ...list]);
  }
  const [column, rows] = [...byColumn].sort((a, b) => b[1].length - a[1].length)[0] ?? [];
  if (!column || !rows) return null;
  const read = rows.map(e => {
    const p = byId.get(e.source)!.properties ?? {}, raw = p[column];
    const said = Object.entries(p).find(([k]) => /^currency( ?code)?$/i.test(k.trim()))?.[1];
    return { who: e.target, amount: moneyIn(raw), currency: currencyIn(String(raw ?? "")) || (typeof said === "string" ? said.trim().toUpperCase() : "") };
  });
  const inHeading = currencyIn(column), known = new Map<string, number>();
  for (const r of read) if (r.amount !== null && (r.currency ||= inHeading)) known.set(r.currency, (known.get(r.currency) ?? 0) + 1);
  const currency = [...known].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  // Beside amounts in two currencies, one with no sign could be either.
  const counted = read.filter((r): r is typeof r & { amount: number } => r.amount !== null && (r.currency === currency || (known.size === 1 && !r.currency)));
  if (counted.length < 3) return null;
  const top = largest(counted, id => NOT_ONE.test(byId.get(id)!.label));
  if (!top) return null;
  const name = byId.get(top.id)!.label, unread = read.filter(r => r.amount === null).length;
  const other = read.length - unread - counted.length, elsewhere = paid.length - rows.length;
  return { id: "spending", recordId: top.id, name, heading: name + " has the biggest total of any supplier",
    detail: partOf(top, currency) + " across " + count(top.rows, "payment") + ", added up from “" + column + "”." +
      (top.minus ? " " + count(top.minus, "refund or other minus figure", "refunds or other minus figures") + " in this data " + (top.minus === 1 ? "is" : "are") + " taken off." : "") +
      (top.larger.length ? " “" + byId.get(top.larger[0])!.label + "” has more, but isn't one named supplier." : "") +
      (unread ? " " + count(unread, "row has", "rows have") + " no amount Mossy could read." : "") +
      (other ? " " + count(other, "payment") + " with a different or unclear currency " + (other === 1 ? "isn't" : "aren't") + " counted." : "") +
      (elsewhere ? " " + count(elsewhere, "payment") + " from files without a “" + column + "” column " + (elsewhere === 1 ? "isn't" : "aren't") + " counted." : "") };
}

function fundingStandOut(byId: Map<string, GraphNode>, flows: FundingFlow[]): StandOut | null {
  const valued = flows.filter((f): f is FundingFlow & { amount: number } => f.amount !== null);
  const currencies = new Set(valued.map(f => f.currency ?? ""));
  if (valued.length < 3 || currencies.size !== 1) return null;
  const currency = [...currencies][0], skip = (id: string) => NOT_ONE.test(byId.get(id)?.label ?? "");
  const given = largest(valued.map(f => ({ who: f.funderId, amount: f.amount })), skip);
  const top = given ?? largest(valued.map(f => ({ who: f.recipientId, amount: f.amount })), skip);
  const name = top && byId.get(top.id)?.label;
  if (!top || !name) return null;
  const unread = flows.length - valued.length;
  return { id: "funding", recordId: top.id, name, heading: name + (given ? " gave the most" : " received the most"),
    detail: partOf(top, currency) + " across " + count(top.rows, "funding record") + "." +
      (top.larger.length ? " “" + byId.get(top.larger[0])!.label + "” has more, but isn't one named organisation." : "") +
      (unread ? " " + count(unread, "funding record has", "funding records have") + " no amount." : "") };
}

/** A record that alone joins two sizeable groups. Rows, places and topics join things by their nature. */
function bridgeStandOut(graph: GraphDocument, byId: Map<string, GraphNode>, isRow: (n: GraphNode) => boolean): StandOut | null {
  const enough = Math.max(4, Math.ceil(graph.nodes.length * 0.05));
  let best: { node: GraphNode; sizes: number[] } | null = null;
  for (const j of junctionGroups(graph)) {
    const node = byId.get(j.nodeId)!;
    if ((j.groupSizes[1] ?? 0) < enough || (best && j.groupSizes[1] <= best.sizes[1]) || isRow(node) || node.type === "place" || node.type === "topic") continue;
    best = { node, sizes: j.groupSizes };
  }
  if (!best) return null;
  const groups = best.sizes.filter(n => n >= enough), name = best.node.label;
  return { id: "bridge", recordId: best.node.id, name, heading: name + " is the only link between " + (groups.length === 2 ? "two" : groups.length) + " groups",
    detail: "Without it, " + (groups.length === 2 ? "a group of " + groups[0].toLocaleString("en-GB") + " records and one of " + groups[1].toLocaleString("en-GB") : "groups of " + groups.slice(0, 3).map(n => n.toLocaleString("en-GB")).join(", ") + (groups.length > 3 ? " and more" : "") + " records") +
      " would have no recorded connection. There may be others your files don't mention." };
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function timeStandOut(recorded: GraphEdge[], payments: Set<string>, what: string): StandOut | null {
  // One row can make several links; it happened once.
  const seen = new Set<string>(), years = new Map<string, number>(), months = new Map<string, number>();
  let dated = 0, withMonth = 0;
  for (const e of recorded) {
    const d = recordedDate(e.properties);
    if (!d) continue;
    const row = payments.has(e.source) ? e.source : e.origin?.recordNumber ? (e.origin.fileName ?? "") + "\u0000" + e.origin.recordNumber : e.id;
    if (seen.has(row)) continue;
    seen.add(row); dated++;
    years.set(String(d.year), (years.get(String(d.year)) ?? 0) + 1);
    if (d.month) { withMonth++; const m = MONTHS[d.month - 1] + " " + d.year; months.set(m, (months.get(m) ?? 0) + 1); }
  }
  const byMonth = years.size <= 3 && withMonth * 5 >= dated * 4, of = byMonth ? withMonth : dated;
  const order = [...(byMonth ? months : years)].sort((a, b) => b[1] - a[1]);
  if (order.length < 2 || order[0][1] < 3 || order[0][1] === order[1][1] || order[0][1] < 1.5 * of / order.length) return null;
  return { id: "time", heading: order[0][0] + " was the busiest " + (byMonth ? "month" : "year"),
    detail: order[0][1].toLocaleString("en-GB") + " of " + count(of, "dated " + what, "dated " + (what === "entry" ? "entries" : what + "s")) + ". Next " + (order[2]?.[1] === order[1][1] ? "were several " + (byMonth ? "months" : "years") : "was " + order[1][0]) + ", with " + order[1][1].toLocaleString("en-GB") + (order[2]?.[1] === order[1][1] ? " each" : "") + "." +
      (byMonth && dated > withMonth ? " " + count(dated - withMonth, "more has", "more have") + " only a year." : "") };
}

function connectionsStandOut(byId: Map<string, GraphNode>, recorded: GraphEdge[]): StandOut | null {
  const near = new Map<string, Set<string>>();
  const add = (a: string, b: string) => { const s = near.get(a); if (s) s.add(b); else near.set(a, new Set([b])); };
  for (const e of recorded) if (e.source !== e.target) { add(e.source, e.target); add(e.target, e.source); }
  const order = [...near].map(([id, s]) => ({ node: byId.get(id), n: s.size })).filter((x): x is { node: GraphNode; n: number } => !!x.node)
    .sort((a, b) => b.n - a.n || a.node.label.localeCompare(b.node.label));
  const [top, next] = order;
  if (!top || top.n < 3) return null;
  const level = order.filter(x => x.n === top.n).length, name = top.node.label;
  if (level > 3 || level * 2 > order.length) return null;
  return { id: "connections", recordId: top.node.id, name, heading: name + (level > 1 ? " is one of the most connected" : " has the most connections"),
    detail: "It is linked to " + count(top.n, "other record") + (level > 1 ? ", the same as " + count(level - 1, "other", "others") : next ? ". Next is " + next.node.label + ", with " + next.n.toLocaleString("en-GB") : "") + "." };
}

function themesStandOut(graph: GraphDocument): StandOut | null {
  const tags = new Map<string, number>();
  let tagged = 0;
  for (const n of graph.nodes) { const own = new Set(n.tags.filter(t => t.trim())); if (own.size) tagged++; for (const t of own) tags.set(t, (tags.get(t) ?? 0) + 1); }
  const [top, next] = [...tags].sort((a, b) => b[1] - a[1]);
  if (!top || !next || top[1] < 3 || top[1] < next[1] * 1.2) return null;
  return { id: "themes", heading: "“" + top[0] + "” is the most common tag",
    detail: "It is on " + top[1].toLocaleString("en-GB") + " of " + count(tagged, "tagged record") + ". Next is “" + next[0] + "”, on " + next[1].toLocaleString("en-GB") + "." };
}

export function standsOut(graph: GraphDocument, flows: FundingFlow[] = fundingFlows(graph)): StandOut[] {
  const byId = new Map(graph.nodes.map(n => [n.id, n]));
  const recorded = graph.edges.filter(e => !e.inferred && byId.has(e.source) && byId.has(e.target));
  // Exact repeats of a row are one record on the map, so they are one payment here.
  const payments = new Set<string>();
  const paid = recorded.filter(e => e.origin?.shape === SPENDING && e.type !== TOGETHER && byId.get(e.source)!.origin?.shape === SPENDING && !payments.has(e.source) && !!payments.add(e.source));
  const isRow = (n: GraphNode) => payments.has(n.id) || n.properties?.mosslineFundingGrant === true;
  const money = [spendingStandOut(byId, paid), fundingStandOut(byId, flows)];
  const found = [...money, bridgeStandOut(graph, byId, isRow),
    timeStandOut(recorded, payments, payments.size && recorded.every(e => payments.has(e.source)) ? "payment" : "entry"), connectionsStandOut(byId, recorded), themesStandOut(graph)]
    .filter((x): x is StandOut => !!x);
  // One point about a record is enough: being paid often is also being linked often.
  return found.filter((x, i) => x.id !== "connections" || !found.slice(0, i).some(y => y.recordId === x.recordId));
}
