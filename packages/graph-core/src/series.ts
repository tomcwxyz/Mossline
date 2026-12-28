import { isRecorded } from "./field-atlas";
import type { GraphDocument, GraphNode } from "./schema";

/**
 * Figures recorded year by year ("2019", "2020/21"…), kept exactly as the
 * source gives them. A missing or unreadable year is a gap, never a zero.
 */
const YEAR = /^(?:fy\s?)?((?:19|20)\d{2})(?:\s?[/–-]\s?(?:\d{2}|\d{4}))?$/i;
export const yearOf = (heading: string): number | null => { const m = heading.trim().match(YEAR); return m ? Number(m[1]) : null; };

export interface YearPoint { year: number; label: string; text: string; value: number | null }
export interface YearSeries { id: string; name: string; otherId?: string; points: YearPoint[] }

const number = (text: string) => {
  const t = text.trim();
  if (!/^[~<>]?-?[£$€]?-?\d[\d,]*(\.\d+)?\s*%?$/.test(t)) return null;
  const n = Number(t.replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : null;
};
function pointsOf(values: Record<string, unknown> | undefined): YearPoint[] {
  const points = Object.entries(values ?? {}).flatMap(([label, v]) => {
    const year = yearOf(label);
    return year === null || v === null || typeof v === "object" ? [] : [{ year, label, text: String(v), value: number(String(v)) }];
  }).sort((a, b) => a.year - b.year);
  return points.filter(p => p.value !== null).length >= 2 ? points : [];
}
/** Yearly figures on a record, and on its recorded links (one per thing measured). */
export function yearSeries(graph: GraphDocument, node: GraphNode): YearSeries[] {
  const out: YearSeries[] = [];
  const own = pointsOf(node.properties);
  if (own.length) out.push({ id: node.id, name: "Recorded figures", points: own });
  const label = new Map<string, string>();
  const edges = graph.edges.filter(e => isRecorded(e) && (e.source === node.id || e.target === node.id));
  if (edges.length) for (const n of graph.nodes) label.set(n.id, n.label);
  for (const e of edges) {
    const points = pointsOf(e.properties);
    const otherId = e.source === node.id ? e.target : e.source;
    if (points.length) out.push({ id: e.id, name: label.get(otherId) ?? otherId, otherId, points });
  }
  return out;
}
