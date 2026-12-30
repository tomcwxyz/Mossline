"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { describeIdentifier, isRecorded, makeEdit, type Edit, type GraphDocument, type GraphNode, type MatchGroup, type MatchReport } from "@mossline/graph-core";
import { TYPE_LABEL } from "./palette";
import { TypeMark } from "./RecordPanel";

/**
 * "Are these the same?", one question at a time. Mossy only asks: records are
 * combined when a person says so, as a change that can be undone and is
 * remembered when data is added again.
 */
const SHOWN = 20;
const fileOf = (n: GraphNode) => n.origin?.system === "edit" ? "Added here"
  : n.origin?.fileName ? n.origin.fileName + (n.origin.recordNumber ? " row " + n.origin.recordNumber : "") : "No source row";

function Question({ group, byId, links, editor, onAnswer }: {
  group: MatchGroup; byId: Map<string, GraphNode>; links: Map<string, number>; editor: string; onAnswer: (edits: Edit[], said: string) => void;
}) {
  const members = group.members.flatMap(m => { const node = byId.get(m.id); return node ? [{ ...m, node }] : []; });
  const [chosen, setChosen] = useState(() => new Set(members.map(m => m.id)));
  const names = [...new Set(members.map(m => m.node.label))];
  const [name, setName] = useState(names[0]);
  // What the source says differently about each: often what settles it.
  const differs = useMemo(() => {
    const values = members.map(m => Object.fromEntries(Object.entries(m.node.properties ?? {})
      .flatMap(([k, v]) => typeof v === "string" && v.trim() && v.length <= 60 && v.trim() !== m.node.label ? [[k, v.trim()]] : [])));
    return [...new Set(values.flatMap(v => Object.keys(v)))].filter(k => new Set(values.map(v => v[k] ?? "")).size > 1).slice(0, 3)
      .map(k => ({ k, by: new Map(members.map((m, i) => [m.id, values[i][k] ?? "not given"])) }));
  }, [group, byId]);
  if (members.length < 2) return null;
  const picked = members.filter(m => chosen.has(m.id)), rest = members.filter(m => !chosen.has(m.id));
  const pickedNames = [...new Set(picked.map(m => m.node.label))];
  const keep = picked.find(m => m.node.label === name) ?? picked[0];
  function combine() {
    const drop = picked.filter(m => m !== keep);
    const edits = [makeEdit({ kind: "merge-nodes", keep: keep.id, drop: drop.map(m => m.id), labels: [keep, ...drop].map(m => m.node.label) }, editor)];
    for (const m of rest) edits.push(makeEdit({ kind: "keep-apart", ids: [keep.id, m.id], labels: [keep.node.label, m.node.label] }, editor));
    onAnswer(edits, "Combined " + picked.length + " records as “" + keep.node.label + "”.");
  }
  const title = "Is this the same? " + names.slice(0, 2).join(" and ");
  return <li><fieldset className="ml-tidy-card">
    <legend className="ml-visually-hidden">{title}</legend>
    <ul>{members.map(m => <li key={m.id}><label>
      <input type="checkbox" checked={chosen.has(m.id)} onChange={e => setChosen(s => { const n = new Set(s); if (e.target.checked) n.add(m.id); else n.delete(m.id); return n; })}/>
      <span><strong>{m.node.label}</strong>
        <small><TypeMark type={m.node.type}/>{[TYPE_LABEL[m.node.type], fileOf(m.node), (links.get(m.id) ?? 0) + (links.get(m.id) === 1 ? " link" : " links"),
          ...(m.node.identifiers ?? []).map(describeIdentifier)].join(" · ")}</small>
        {differs.length > 0 && <small>{differs.map(d => d.k + ": " + d.by.get(m.id)).join(" · ")}</small>}
        {(m.why.length > 0 || m.against.length > 0) && <small className="ml-tidy-why">{[...m.why, ...m.against].join(" · ")}</small>}</span>
    </label></li>)}</ul>
    {pickedNames.length > 1 && <label className="ml-tidy-name"><span>Keep the name</span>
      <select value={keep.node.label} onChange={e => setName(e.target.value)}>{pickedNames.map(n => <option key={n}>{n}</option>)}</select></label>}
    <div className="ml-tidy-actions">
      <button type="button" className="ml-solid" disabled={picked.length < 2} onClick={combine}>
        {rest.length ? "Combine the " + picked.length + " ticked" : "Same, combine them"}</button>
      <button type="button" className="ml-quiet" onClick={() => onAnswer([makeEdit({ kind: "keep-apart", ids: members.map(m => m.id), labels: members.map(m => m.node.label) }, editor)],
        "Kept apart. Mossy won’t ask about these again.")}>Different, keep apart</button>
    </div>
  </fieldset></li>;
}

export function TidyUp({ graph, report, editor, onAdd, onUndo, onClose }: {
  graph: GraphDocument; report: MatchReport | null; editor: string; onAdd: (edits: Edit[]) => boolean; onUndo: (ids: string[]) => void; onClose: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [limit, setLimit] = useState(SHOWN);
  const [last, setLast] = useState<{ ids: string[]; said: string } | null>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const byId = useMemo(() => new Map(graph.nodes.map(n => [n.id, n])), [graph]);
  const links = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of graph.edges) if (isRecorded(e)) for (const id of new Set([e.source, e.target])) m.set(id, (m.get(id) ?? 0) + 1);
    return m;
  }, [graph]);
  function answer(edits: Edit[], said: string) {
    if (!onAdd(edits)) return;
    setLast({ ids: edits.map(e => e.id), said });
    // The card that held the focus has gone.
    heading.current?.focus();
  }
  const groups = report?.groups ?? [];
  return <div className="ml-empty-panel ml-tidy">
    <button type="button" className="ml-link-button ml-tidy-back" onClick={onClose}>← What Mossy found</button>
    <h2 ref={heading} tabIndex={-1}>Are these the same?</h2>
    <p>Mossy looks for names that are nearly alike and never joins them itself. Your files stay as they were, and you can undo any answer.</p>
    <div role="status">{last && <p className="ml-tidy-said">{last.said}{" "}
      <button type="button" className="ml-link-button" onClick={() => { onUndo(last.ids); setLast(null); heading.current?.focus(); }}>Undo</button></p>}</div>
    {!report ? <p className="ml-small">Looking through {graph.nodes.length.toLocaleString("en-GB")} records…</p>
      : groups.length === 0 ? <p><strong>Nothing left to check.</strong> No other names look alike enough to ask about.</p>
      : <>
        <h3 className="ml-section-title ml-section-title--pencil"><span className="ml-key-pencil"/>{groups.length.toLocaleString("en-GB")} to check</h3>
        <ul className="ml-tidy-list">{groups.slice(0, limit).map(g => <Question key={g.key} group={g} byId={byId} links={links} editor={editor} onAnswer={answer}/>)}</ul>
        {groups.length > limit && <button type="button" className="ml-link-button" onClick={() => setLimit(n => n + SHOWN)}>Show {Math.min(SHOWN, groups.length - limit)} more</button>}
      </>}
    {(report?.tooCommon.length ?? 0) > 0 && <p className="ml-small">Not asked about, because so many records share the name:{" "}
      {report!.tooCommon.slice(0, 3).map(t => "“" + t.label + "” (" + t.records.toLocaleString("en-GB") + ")").join(", ")}{report!.tooCommon.length > 3 && ", and " + (report!.tooCommon.length - 3).toLocaleString("en-GB") + " more"}.</p>}
  </div>;
}
