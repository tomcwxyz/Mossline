import type { GraphDocument, GraphNode } from "./schema";

/**
 * Finds records that may be the same thing recorded twice, for a person to
 * decide. It never joins anything itself.
 *
 * Three ideas come from probabilistic record linkage (as in the Ministry of
 * Justice's Splink): a word found in many names says little, details shared
 * beyond the name back up a weaker match, and every suggestion explains
 * itself. There is no percentage, because one name column cannot support one.
 */
export interface MatchMember {
  id: string;
  /** Why this may be the same as the first record in the group. Empty for the first. */
  why: string[];
  /** What suggests they are different. */
  against: string[];
}
export interface MatchGroup { key: string; members: MatchMember[]; strength: number }
export interface MatchReport {
  groups: MatchGroup[];
  /** Names on so many records that they are probably a category, so they are not asked about. */
  tooCommon: { label: string; records: number }[];
}

const MOST_IN_GROUP = 12;
/** Words that say what kind of body it is in law, or nothing at all. */
const FREE = new Set(["the", "and", "of", "for", "limited", "plc", "llp", "cic", "cio", "inc"]);
/** Words a name often gains or loses. They matter, but not as much as the rest. */
const GENERIC = new Set(["trust", "foundation", "charity", "charitable", "association", "group", "society", "organisation", "company", "services", "service", "uk", "project"]);
const SAME_WORD: Record<string, string> = { ltd: "limited", assoc: "association", assn: "association", org: "organisation", organization: "organisation",
  st: "saint", center: "centre", soc: "society", co: "company", program: "programme" };

export function nameWords(label: string): string[] {
  return label.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/charitable incorporated organi[sz]ation|community interest company/g, " ").replace(/['’`]/g, "")
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(w => SAME_WORD[w] ?? w);
}
/** One letter added, missing, changed, or two neighbours swapped. */
export function oneLetterApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const x = a.slice(i), y = b.slice(i);
  return x.slice(1) === y.slice(1) || x.slice(1) === y || x === y.slice(1) ||
    (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}

const DETAILS: { name: string; heading: RegExp; read: (v: string) => string }[] = [
  { name: "postcode", heading: /^post ?code$|\bpostcode$/i, read: v => v.toUpperCase().replace(/\s+/g, "").match(/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/)?.[0] ?? "" },
  { name: "email", heading: /e-?mail/i, read: v => v.trim().toLowerCase().match(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)?.[0] ?? "" },
  { name: "website", heading: /website|web ?site|^url$|web address/i, read: v => v.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "").match(/^[^\s/]+\.[a-z]{2,}(\/\S*)?$/)?.[0] ?? "" },
  { name: "phone number", heading: /phone|mobile/i, read: v => { const d = v.replace(/\D/g, "").replace(/^44/, "0"); return d.length >= 10 ? d : ""; } }
];

interface Entry {
  node: GraphNode; words: string[]; core: string[]; extra: string[]; coreKey: string; joined: string; details: Map<string, string>;
}
function entryFor(node: GraphNode): Entry | null {
  // A payment is named "Acorn Print · 01/04/2024": it is the supplier that may be the same, not the payment.
  if (/ · ([^·]*\d[^·]*|undated)$/.test(node.label)) return null;
  const all = nameWords(node.label);
  const words = all.filter(w => !FREE.has(w));
  // A date, a number or a couple of letters is not a name.
  if (words.join("").length < 3 || !/\p{L}{2}/u.test(words.join(" ")) ) return null;
  let core = words.filter(w => !GENERIC.has(w));
  if (!core.length) core = words;
  const extra = words.filter(w => !core.includes(w));
  const details = new Map<string, string>();
  for (const [k, v] of Object.entries(node.properties ?? {})) if (typeof v === "string") for (const d of DETAILS) {
    if (!d.heading.test(k) || details.has(d.name)) continue;
    const value = d.read(v);
    if (value) details.set(d.name, value);
  }
  core = [...core].sort();
  return { node, words, core, extra, coreKey: core.join(" "), joined: words.join(""), details };
}

const within = (a: string[], b: string[]) => a.every(w => b.includes(w));
/** Words as the person typed them, not as they were compared. */
const quoted = (words: string[], ...from: Entry[]) => words.map(w => "“" +
  (from.flatMap(e => e.node.label.split(/[^\p{L}\p{N}\p{M}'’]+/u)).find(t => nameWords(t)[0] === w) ?? w) + "”").join(" and ");
const pairKey = (a: string, b: string) => a < b ? a + "\u0000" + b : b + "\u0000" + a;
const registered = (n: GraphNode) => (n.identifiers ?? []).filter(x => x.startsWith("GB-"));
const kind = (n: GraphNode) => n.type === "funder" ? "organisation" : n.type;

/** `apart` holds pairs a person has already said are different. */
export function findMatches(graph: GraphDocument, apart: Iterable<readonly [string, string]> = []): MatchReport {
  const entries = graph.nodes.flatMap(n => entryFor(n) ?? []);
  const different = new Set([...apart].map(([a, b]) => pairKey(a, b)));
  // Two records the source links to each other are two things.
  for (const e of graph.edges) if (!e.inferred) different.add(pairKey(e.source, e.target));

  /* How many different names use each word. */
  const names = new Map<string, Entry>();
  for (const e of entries) if (!names.has(e.joined)) names.set(e.joined, e);
  const uses = new Map<string, number>();
  for (const e of names.values()) for (const w of new Set(e.core)) uses.set(w, (uses.get(w) ?? 0) + 1);

  const pairs = new Map<string, { a: Entry; b: Entry; score: number; why: string[]; against: string[] }>();
  function consider(a: Entry, b: Entry) {
    if (a === b) return;
    const key = pairKey(a.node.id, b.node.id);
    if (pairs.has(key) || different.has(key)) return;
    const ka = kind(a.node), kb = kind(b.node);
    if (ka !== kb && ka !== "other" && kb !== "other") return;
    const ra = registered(a.node), rb = registered(b.node);
    // Two registered numbers of one kind that differ are two bodies.
    if (ra.some(x => rb.some(y => x !== y && x.split("-")[1] === y.split("-")[1]))) return;
    const shared: string[] = [], differs: string[] = [];
    for (const [name, value] of a.details) {
      const other = b.details.get(name);
      if (other) (other === value ? shared : differs).push(name);
    }
    const name = compareNames(a, b, uses, shared.length > 0);
    if (!name) return;
    // People share names, and near-misses with different details are usually different.
    if ((ka === "person" || kb === "person") && !shared.some(s => s !== "postcode") && !(shared.length && name.score >= 3)) return;
    if (name.score < 3 && differs.includes("postcode")) return;
    pairs.set(key, { a, b, score: name.score + shared.length * 2 - differs.length,
      why: [name.why, ...shared.map(s => "Same " + s)], against: differs.map(d => "Different " + d + (d === "email" ? " address" : "")) });
  }

  /* Only records sharing a key are compared, so large maps stay quick. */
  const buckets = new Map<string, Entry[]>();
  const put = (key: string, e: Entry) => { const list = buckets.get(key); if (list) list.push(e); else buckets.set(key, [e]); };
  const tooCommon = new Map<string, { label: string; records: number }>();
  const run = () => {
    for (const [key, list] of buckets) {
      if (list.length < 2) continue;
      if (list.length > MOST_IN_GROUP) {
        if (key.startsWith("name:")) tooCommon.set(key, { label: list[0].node.label, records: list.length });
        continue;
      }
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) consider(list[i], list[j]);
    }
    buckets.clear();
  };
  const count = new Map<string, number>();
  for (const e of entries) count.set(e.joined, (count.get(e.joined) ?? 0) + 1);
  const usable = entries.filter(e => { if (count.get(e.joined)! <= MOST_IN_GROUP) return true; put("name:" + e.joined, e); return false; });
  for (const e of usable) { put("joined:" + e.joined, e); put("core:" + e.coreKey, e); for (const [n, v] of e.details) put(n + ":" + v, e); }
  run();
  // Names one letter apart share a version of the name with that letter taken out.
  for (const e of usable) e.core.forEach((w, i) => {
    if (w.length < 4 || /\d/.test(w)) return;
    const rest = e.core.filter((_, j) => j !== i).join(" ") + "|";
    const forms = new Set([w]);
    for (let c = 0; c < w.length; c++) forms.add(w.slice(0, c) + w.slice(c + 1));
    for (const f of forms) put(rest + f, e);
  });
  run();
  /* “BHF” beside “British Heart Foundation”, when only one name fits. */
  const initials = new Map<string, Set<string>>();
  for (const e of names.values()) if (e.words.length >= 3) for (const w of [nameWords(e.node.label), e.words]) {
    const k = w.map(x => x[0]).join("");
    initials.set(k, (initials.get(k) ?? new Set()).add(e.joined));
  }
  const short = usable.filter(e => /^[A-Z]{3,6}$/.test(e.node.label.trim()) && initials.get(e.node.label.trim().toLowerCase())?.size === 1);
  if (short.length) {
    const wanted = new Map<string, Entry[]>();
    for (const e of short) { const k = [...initials.get(e.node.label.trim().toLowerCase())!][0]; wanted.set(k, [...(wanted.get(k) ?? []), e]); }
    for (const e of usable) for (const s of wanted.get(e.joined) ?? []) consider(s, e);
  }

  /*
   * Groups are built round one record that every other member matches directly.
   * Following chains (A like B, B like C) would join things that are not alike.
   */
  const near = new Map<string, { other: Entry; score: number; why: string[]; against: string[] }[]>();
  for (const p of pairs.values()) for (const [me, other] of [[p.a, p.b], [p.b, p.a]]) {
    const list = near.get(me.node.id) ?? [];
    list.push({ other, score: p.score, why: p.why, against: p.against }); near.set(me.node.id, list);
  }
  const degree = new Map<string, number>();
  for (const e of graph.edges) if (!e.inferred) for (const id of [e.source, e.target]) degree.set(id, (degree.get(id) ?? 0) + 1);
  const best = (e: Entry) => [near.get(e.node.id)!.reduce((sum, n) => sum + n.score, 0), registered(e.node).length, degree.get(e.node.id) ?? 0, e.node.label.length];
  const centres = entries.filter(e => near.has(e.node.id)).map(e => ({ e, rank: best(e) }))
    .sort((x, y) => { for (let i = 0; i < 4; i++) if (x.rank[i] !== y.rank[i]) return y.rank[i] - x.rank[i]; return x.e.node.id < y.e.node.id ? -1 : 1; });
  const used = new Set<string>();
  const groups: MatchGroup[] = [];
  for (const { e } of centres) {
    if (used.has(e.node.id)) continue;
    const members: MatchMember[] = [{ id: e.node.id, why: [], against: [] }];
    let strength = 0;
    for (const n of [...near.get(e.node.id)!].sort((x, y) => y.score - x.score)) {
      const id = n.other.node.id;
      if (used.has(id) || members.some(m => m.id !== e.node.id && !pairs.has(pairKey(m.id, id)))) continue;
      members.push({ id, why: n.why, against: n.against }); strength = Math.max(strength, n.score);
    }
    if (members.length < 2) continue;
    for (const m of members) used.add(m.id);
    groups.push({ key: members.map(m => m.id).sort().join("\u0000"), members, strength });
  }
  groups.sort((x, y) => y.strength - x.strength);
  return { groups, tooCommon: [...tooCommon.values()].sort((a, b) => b.records - a.records) };
}

function compareNames(a: Entry, b: Entry, uses: Map<string, number>, backed: boolean): { score: number; why: string } | null {
  if (a.joined === b.joined) return { score: 3, why: a.node.label.trim().toLowerCase() === b.node.label.trim().toLowerCase() ? "Same name" : "Same name, written differently" };
  const extraDiffers = [...a.extra.filter(w => !b.extra.includes(w)), ...b.extra.filter(w => !a.extra.includes(w))];
  const oneSided = within(a.extra, b.extra) || within(b.extra, a.extra);
  // A single word that many names use (“Leeds”) is no evidence by itself.
  const common = a.core.length === 1 && (uses.get(a.core[0]) ?? 0) > 3;
  if (a.coreKey === b.coreKey) {
    if (!extraDiffers.length) return { score: 3, why: "Same words in a different order" };
    return backed || (oneSided && !common) ? { score: 2, why: "Same name apart from " + quoted(extraDiffers, a, b) } : null;
  }
  const onlyA = a.core.filter(w => !b.core.includes(w)), onlyB = b.core.filter(w => !a.core.includes(w));
  if (onlyA.length === 1 && onlyB.length === 1) {
    const [x] = onlyA, [y] = onlyB;
    // Two words that several names each use are two words, not a slip.
    const bothUsed = (uses.get(x) ?? 0) > 2 && (uses.get(y) ?? 0) > 2;
    if (Math.max(x.length, y.length) >= 5 && x[0] === y[0] && !/\d/.test(x + y) && oneLetterApart(x, y) && (backed || (oneSided && !bothUsed)))
      return { score: 2, why: "One letter apart: " + quoted([x, y], a, b) };
  }
  for (const [s, l] of [[a, b], [b, a]]) if (/^[A-Z]{3,6}$/.test(s.node.label.trim())) {
    const k = s.node.label.trim().toLowerCase();
    if ([nameWords(l.node.label), l.words].some(w => w.length >= 3 && w.map(x => x[0]).join("") === k)) return { score: 1, why: "“" + s.node.label.trim() + "” fits the initials of the other name" };
  }
  // One name inside the other is often a branch, so it needs another detail to agree.
  if (backed && (!onlyA.length || !onlyB.length) && !/\d/.test([...onlyA, ...onlyB].join("")) && a.core.some(w => b.core.includes(w) && (uses.get(w) ?? 0) <= 3))
    return { score: 1, why: "One name contains the other" };
  return null;
}
