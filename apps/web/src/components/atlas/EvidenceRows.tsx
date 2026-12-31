"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { EvidenceRow, GraphDocument, SourceOrigin, StandOut } from "@mossline/graph-core";

const SHOWN = 30;
/** Values Mossy keeps for its own sums, beside the row's own. */
const OWN = new Set(["mosslineFundingGrant", "funderId", "recipientId", "amountAwarded", "awardDate"]);

/** "spend.csv, rows 2 and 3". An exact repeat of a row is one record with two receipts. */
function where(origins: SourceOrigin[]): string {
  const files = new Map<string, Set<number>>();
  for (const o of origins) {
    const file = o.system === "edit" ? "Added in Mossy" : o.fileName ?? "Source file not named", rows = files.get(file) ?? new Set<number>();
    if (o.recordNumber) rows.add(o.recordNumber);
    files.set(file, rows);
  }
  return [...files].map(([file, rows]) => {
    const n = [...rows].sort((a, b) => a - b);
    return file + (n.length ? ", row" + (n.length > 1 ? "s " : " ") + (n.length > 1 ? n.slice(0, -1).join(", ") + " and " + n[n.length - 1] : n[0]) : "");
  }).join("; ") || "No source row recorded";
}

/** The rows behind something Mossy found: what was counted, what wasn't, and why. */
export function EvidenceRows({ graph, shown, point, alike, onPick, onClose, onNetwork, onTidy }: {
  graph: GraphDocument;
  /** What the filters leave in view. */
  shown: GraphDocument;
  point: StandOut;
  /** Records whose names look like this one's, not yet answered. */
  alike?: string[];
  onPick: (id: string) => void; onClose: () => void;
  /** Present when another lens is open. */
  onNetwork?: () => void;
  onTidy: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [limit, setLimit] = useState(SHOWN);
  useEffect(() => { heading.current?.focus(); setLimit(SHOWN); }, [point.id]);
  const nodes = useMemo(() => new Map(graph.nodes.map(n => [n.id, n])), [graph]);
  const edges = useMemo(() => new Map(graph.edges.map(e => [e.id, e])), [graph]);
  const hidden = useMemo(() => {
    const visible = new Set(shown.nodes.map(n => n.id));
    return point.rows.filter(r => r.nodeId ? !visible.has(r.nodeId) : r.edgeIds.some(id => { const e = edges.get(id); return e && !(visible.has(e.source) && visible.has(e.target)); })).length;
  }, [shown, point, edges]);
  const n = (x: number) => x.toLocaleString("en-GB");
  const name = (id: string) => nodes.get(id)?.label ?? "a record no longer in this map";

  function line(row: EvidenceRow) {
    const node = row.nodeId ? nodes.get(row.nodeId) : undefined, edge = edges.get(row.edgeIds[0]);
    const origins = node ? (node.receipts?.length ? node.receipts : node.origin ? [node.origin] : []).filter(o => o.system !== "edit" || node.origin?.system === "edit")
      : edge?.origin ? [edge.origin] : [];
    const values = Object.entries((node ?? edge)?.properties ?? {}).filter(([k, v]) => !OWN.has(k) && v !== null && v !== "" && typeof v !== "object");
    return <li key={row.nodeId ?? row.edgeIds[0]}>
      {node ? <button type="button" className="ml-link-button" onClick={() => onPick(node.id)}>{node.label}</button>
        : edge ? <span><button type="button" className="ml-link-button" onClick={() => onPick(edge.source)}>{name(edge.source)}</button>{" "}{edge.type}{" "}
          <button type="button" className="ml-link-button" onClick={() => onPick(edge.target)}>{name(edge.target)}</button></span> : <span>A link no longer in this map</span>}
      {row.value && <span className="ml-rows-value">{row.value}</span>}
      {values.length ? <details><summary>{where(origins)}</summary>
        <dl>{values.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>)}</dl></details> : <span className="ml-small">{where(origins)}</span>}
    </li>;
  }
  return <div className="ml-empty-panel ml-rows">
    <button type="button" className="ml-link-button ml-tidy-back" onClick={onClose}>← What Mossy found</button>
    <h2 ref={heading} tabIndex={-1}>{point.heading}</h2>
    <p>{point.detail}</p>
    {!!alike?.length && <p className="ml-rows-note">“{name(alike[0])}”{alike.length > 1 && " and " + n(alike.length - 1) + (alike.length === 2 ? " other" : " others")} may be the same as “{point.name}”.
      {" "}If so, {alike.length > 1 ? "their" : "its"} rows are missing from this figure. <button type="button" className="ml-link-button" onClick={onTidy}>Check names</button></p>}
    <h3 className="ml-section-title">{point.rows.length === 1 ? "The " + point.rowsAre[0] : "The " + n(point.rows.length) + " " + point.rowsAre[1]} behind this</h3>
    <p className="ml-small">{onNetwork ? <button type="button" className="ml-link-button" onClick={onNetwork}>Show these in the network</button> : "Picked out in the network."}
      {hidden > 0 && " " + n(hidden) + " can't be seen there because of your filters."}</p>
    <ul className="ml-rows-list" aria-label={point.rowsAre[1] + " counted"}>{point.rows.slice(0, limit).map(line)}</ul>
    {point.rows.length > limit && <button type="button" className="ml-link-button" onClick={() => setLimit(l => l + SHOWN)}>Show {n(Math.min(SHOWN, point.rows.length - limit))} more</button>}
    {point.total && <p className="ml-rows-total"><span>Total</span><span className="ml-rows-value">{point.total}</span></p>}
    {point.left.map(l => <details key={l.why} className="ml-rows-left"><summary>Not counted: {l.why.charAt(0).toLowerCase() + l.why.slice(1)} · {n(l.rows.length)}</summary>
      <ul className="ml-rows-list">{l.rows.slice(0, 100).map(line)}</ul>
      {l.rows.length > 100 && <p className="ml-small">The first 100 of {n(l.rows.length)}.</p>}</details>)}
  </div>;
}
