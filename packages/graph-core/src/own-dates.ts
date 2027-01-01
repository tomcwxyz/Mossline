import { isoDate, recordedDate, writtenDate, writtenDateColumn, type ReadDate } from "./dates";
import type { GraphDocument, GraphEdge } from "./schema";

/** A date that belongs to a record itself, such as one row of a plain list of events. */
export interface OwnDate { when: ReadDate; written: string; column: string }

const rowOf = (o: { fileName?: string; recordNumber?: number } | undefined) => o?.recordNumber ? (o.fileName ?? "") + "\u0000" + o.recordNumber : "";

/**
 * Records that carry a date none of their links already tells. One row can
 * date both a record and its links; it happened once, so the link speaks for
 * it. A record described over several rows may hold several dates: picking one
 * would be a guess, so those are named in `several` and not placed.
 */
export function ownDates(graph: GraphDocument): { dates: Map<string, OwnDate>; several: string[] } {
  const dates = new Map<string, OwnDate>(), several: string[] = [];
  const links = new Map<string, GraphEdge[]>();
  const add = (id: string, e: GraphEdge) => { const l = links.get(id); if (l) l.push(e); else links.set(id, [e]); };
  for (const e of graph.edges) if (!e.inferred && recordedDate(e.properties)) { add(e.source, e); add(e.target, e); }
  for (const n of graph.nodes) {
    const column = n.properties ? writtenDateColumn(n.properties) : "";
    if (!column || n.properties!.mosslineFundingGrant === true && links.has(n.id)) continue;
    const when = recordedDate(n.properties);
    if (!when) continue;
    const mine = links.get(n.id);
    if (mine) {
      const rows = new Set([n.origin, ...(n.receipts ?? [])].map(rowOf).filter(Boolean)), iso = isoDate(when);
      if (mine.some(e => rows.has(rowOf(e.origin)) || isoDate(recordedDate(e.properties)!) === iso)) continue;
    }
    const written = writtenDate(n.properties!);
    if (written.includes("; ")) { several.push(n.id); continue; }
    dates.set(n.id, { when, written, column });
  }
  return { dates, several };
}
