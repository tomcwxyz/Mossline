"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { describeIdentifier, isoDate, mergePairs, readDate, unansweredPairs, type DateOrder, type Edit, type EditedMap, type GraphDocument, type NodeType, type Shape, type UseMode } from "@mossline/graph-core";
import type { AddCommand, AddMessage, AddReport, MapFile, TableInfo } from "../workers/add-data.worker";
import { useAtlasTheme } from "./atlas/theme";
import { ThemeButton, Wordmark } from "./atlas/Wordmark";
import { TypeMark } from "./atlas/RecordPanel";
import { TYPE_LABEL, TYPE_PLURAL } from "./atlas/palette";
import { canReviewDirectly } from "../lib/import-journey";
import type {RichLabExample} from "../lib/throw-lab-examples";

/**
 * One way in for every kind of file: 360Giving grants, register downloads,
 * Kumu maps and ordinary spreadsheets. Each table is read by a shape (what a
 * row means), joined to the rest on identifiers, and checked by the person
 * before anything is saved.
 */
const SAMPLE_FILES = ["360giving-grants.csv", "360giving-grants.json", "publicextract.charity.txt", "publicextract.charity_trustee.txt",
  "publicextract.charity_classification.txt", "companies-house.csv", "kumu-map.xlsx"];
const REGISTER = /^(charity-commission|companies-house)/;
const ALWAYS_FILL = new Set(["charity-commission-classification", "charity-commission-area", "charity-commission-trustees"]);
const NAMES_PEOPLE = new Set(["charity-commission-trustees"]);
const TYPES: NodeType[] = ["organisation", "project", "funder", "person", "place", "topic", "other"];
const ATTRIBUTION = "Approximate places use postcode data from the ONS Postcode Directory: contains OS data © Crown copyright and database right 2026; " +
  "contains Royal Mail data © Royal Mail copyright and database right 2026; source: Office for National Statistics, Open Government Licence v3.0. " +
  "Northern Ireland postcodes are not included.";

type Plan = { include: boolean; match: number; use: UseMode; labelColumn: string; type: NodeType | ""; without: string[] };
type Phase = "choose" | "plan" | "review";
export type AddTarget = "add" | "new";

const bytes = (n: number) => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + " MB" : Math.max(1, Math.round(n / 1e3)) + " KB";
const count = (n: number, one: string, many = one + "s") => n.toLocaleString("en-GB") + " " + (n === 1 ? one : many);
const shapeOf = (t: TableInfo, p: Plan): Shape => {
  const m = t.matches[p.match]?.shape;
  if (!m || t.matches[p.match].builtIn || !m.records.length) return m;
  // Lists of names the person asked not to connect.
  const off = new Set(m.records.filter(r => (r.list || r.marks) && p.without.includes(r.key)).map(r => r.key));
  const [first, ...others] = m.records;
  const rest = others.filter(r => !off.has(r.key));
  return { ...m, links: m.links.filter(l => !(typeof l.to === "string" && off.has(l.to))), records: [{ ...first, ...(p.labelColumn ? { label: "{" + p.labelColumn + "}" } : {}),
    ...(p.type ? { type: p.type, typeFallback: p.type } : {}) }, ...rest] };
};

/** "01/04/2024 is 1 April 2024", for each way round. */
const inWords = (written: string, order: DateOrder) => {
  const d = readDate(written, order);
  return d ? new Date(isoDate(d) + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : written;
};
const NO_ANSWERS: Pick<EditedMap, "merged" | "apart"> = { merged: new Map(), apart: [] };

export function AddData({ base, answers = NO_ANSWERS, editor = "you", baseTitle, canAddToBase, startWith = "new", intent = "general", starter, onClose, onCommit, onPreview, onLargeFunding }: {
  base: GraphDocument | null; baseTitle: string;
  /** What has already been combined or kept apart in the open map, so it isn't asked again. */
  answers?: Pick<EditedMap, "merged" | "apart">; editor?: string; canAddToBase: boolean; startWith?: AddTarget; intent?: "general" | "funding" | "the-list";
  /** Optional fictional source files, opened through exactly the same parser as a real upload. */
  starter?: RichLabExample;
  /** Saves the result; resolves to true, or to a message saying why it could not. */
  onClose: () => void; onCommit: (graph: GraphDocument, target: AddTarget, title: string, summary: string, edits: Edit[]) => Promise<true | string>;
  /** Starts a session-only editable preview. This MUST NOT save anything. */
  onPreview?: (graph: GraphDocument, title: string, summary: string, edits: Edit[]) => void;
  onLargeFunding?: () => void;
}) {
  const [theme, chooseTheme] = useAtlasTheme();
  const worker = useRef<Worker | null>(null);
  const request = useRef(0);
  const [phase, setPhase] = useState<Phase>("choose");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [tables, setTables] = useState<TableInfo[]>([]);
  const [maps, setMaps] = useState<(MapFile & { include: boolean })[]>([]);
  const [problems, setProblems] = useState<{ file: string; message: string }[]>([]);
  const [plans, setPlans] = useState<Record<string, Plan>>({});
  const [report, setReport] = useState<AddReport | null>(null);
  const [merge, setMerge] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState<AddTarget>(canAddToBase ? startWith : "new");
  const [title, setTitle] = useState("");
  const [consent, setConsent] = useState(false);
  const [exactNote, setExactNote] = useState("");
  const [dragging, setDragging] = useState(false);
  const [pasted, setPasted] = useState("");
  // Only surface manual table configuration when the proposed interpretation is uncertain.
  const [showTechnical,setShowTechnical]=useState(false);
  const pending = useRef<Map<number, (m: AddMessage) => void>>(new Map());
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const w = new Worker(new URL("../workers/add-data.worker.ts", import.meta.url), { type: "module" });
    worker.current = w;
    w.onmessage = (event: MessageEvent<AddMessage>) => {
      const m = event.data;
      if (m.id !== request.current) return;
      if (m.kind === "stage") { setBusy(m.message); return; }
      const done = pending.current.get(m.id);
      pending.current.delete(m.id);
      setBusy("");
      if (m.kind === "failed") { setError(m.message); return; }
      done?.(m);
    };
    w.onerror = () => { setBusy(""); setError("The file reader stopped unexpectedly. Try fewer or smaller files."); };
    return () => { w.terminate(); worker.current = null; };
  }, []);
  useEffect(() => { heading.current?.focus(); }, [phase]);

  const send = useCallback((command: AddCommand, start: string, then: (m: AddMessage) => void) => {
    if (!worker.current) return;
    request.current = command.id;
    pending.current.set(command.id, then);
    setError(""); setBusy(start);
    worker.current.postMessage(command);
  }, []);

  /* ---- 1. Files ---------------------------------------------------------- */
  const readFiles = useCallback((files: File[], name?: string, requestedTarget: AddTarget = target) => {
    if (!files.length) return;
    send({ kind: "read", id: ++request.current, files }, "Opening your files…", m => {
      if (m.kind !== "tables") return;
      const register = (t: TableInfo) => REGISTER.test(t.matches[0]?.shape.id ?? "");
      const others = m.tables.some(t => !register(t)) || m.maps.length > 0;
      const haveRecords = (requestedTarget === "add" && (base?.nodes.length ?? 0) > 0) || others;
      const next: Record<string, Plan> = {};
      for (const t of m.tables) {
        const id = t.matches[0]?.shape.id ?? "";
        const fill = t.large || ALWAYS_FILL.has(id) || (register(t) && haveRecords);
        next[t.name] = { include: true, match: 0, use: fill ? "fill" : "records", labelColumn: "", type: "", without: [] };
      }
      const proposedTitle = name ?? (title || (m.tables[0]?.file.replace(/\.(csv|tsv|txt|json|xlsx)$/i, "").replace(/[_.-]+/g, " ") ?? m.maps[0]?.title ?? "New map"));
      setTables(m.tables); setMaps(m.maps.map(x => ({ ...x, include: true }))); setProblems(m.problems);
      setPlans(next); setReport(null); setMerge(new Set()); setTitle(proposedTitle);
      setShowTechnical(m.tables.some(t=>!t.matches[0]?.builtIn||(t.matches[0]?.missing.length??0)>0) ||
        (m.tables.length>0 && !Object.values(next).some(p=>p.use==="records") && !haveRecords));
      if (!m.tables.length && !m.maps.length) {
        setError(m.problems.length?m.problems.map(p=>p.file+": "+p.message).join(" "):
          "Mossy couldn't find any tables or records in these files. Try a CSV, Excel workbook or Mossy JSON map.");
        return;
      }
      // The proposal is still reversible. For normal uploads only the user's
      // explicit 'See my map' action saves anything. Curated Throw Lab examples
      // are explicitly opened by selecting Explore in Mossy, so can open faster.
      setPhase("plan");
      if (canReviewDirectly(m.tables,m.maps,m.problems,next,
        requestedTarget === "add" && (base?.nodes.length ?? 0)>0)) {
        send({kind:"apply",id:++request.current,base:requestedTarget==="add"?base:null,title:proposedTitle,
          maps:m.maps.map(x=>x.file),
          plans:m.tables.map(t=>({table:t.name,shape:shapeOf(t,next[t.name]),use:next[t.name].use}))},
        "Checking records and connections…",result=>{
          if(result.kind!=="result")return;
          setReport(result.report);setMerge(new Set());setConsent(false);setExactNote("");
          // A curated example is the one safe exception to a second approval
          // screen. Read the actual files first, and only skip when every source
          // row was understood and no names/relationships need resolving.
          const cleanExample=!!starter&&requestedTarget==="new"&&m.problems.length===0
            &&result.report.sameName.length===0
            &&result.report.tables.every(t=>t.used===t.rows&&t.unresolvedLinks===0&&t.skipped.length===0
              &&t.exactRepeats===0&&t.sharedIdentifier===0&&t.unnamedRows===0&&t.repeatedNames.length===0);
          if(cleanExample){
            send({kind:"finish",id:++request.current},
              "Opening the example map…",async final=>{
                if(final.kind!=="graph")return;
                const saved=await onCommit(final.graph,"new",proposedTitle,
                  "Opened from the original Throw Lab source files. Source records and relationships are available under What Mossy knows.",[]);
                if(saved!==true){setPhase("review");setError(saved+" Your files are still open here.");}
              });
          }else setPhase("review");
        });
      }
    });
  }, [send, target, base, title, starter, onCommit]);
  // Loading a Throw Lab example is not a shortcut to a canned graph. The
  // actual source files pass through the same worker, review and edit controls.
  const openedStarter=useRef(false);
  useEffect(()=>{
    if(!starter||openedStarter.current)return;
    let cancelled=false;
    void Promise.all(starter.files.map(async file=>{
      const res=await fetch(file.path);
      if(!res.ok)throw Error("Could not load "+file.name+" ("+res.status+").");
      return new File([await res.blob()],file.name,{
        type:file.name.endsWith(".json")?"application/json":"text/csv"
      });
    })).then(files=>{
      if(cancelled||openedStarter.current)return;
      openedStarter.current=true;
      setTarget("new");
      readFiles(files,starter.title,"new");
    }).catch(error=>{
      if(!cancelled)setError(error instanceof Error?error.message:"Could not open the example's source files.");
    });
    return ()=>{cancelled=true;};
  },[starter,readFiles]);

  async function trySamples(names = SAMPLE_FILES, title = "Invented sample data") {
    setBusy("Fetching the sample files…");
    try {
      const files = await Promise.all(names.map(async name => {
        const res = await fetch("/samples/" + name);
        if (!res.ok) throw Error(name);
        return new File([await res.blob()], name);
      }));
      readFiles(files, title);
    } catch { setBusy(""); setError("Could not fetch the sample files."); }
  }
  async function tryTheList() {
    setBusy("Retrieving The List's published records…");
    setError("");
    try {
      const response = await fetch("/api/sources/the-list", { cache: "no-store" });
      const data = await response.json() as { graph?: GraphDocument; count?: number; error?: string; detail?: string };
      if (!response.ok || !data.graph) throw Error(data.detail || data.error || "The List is unavailable.");
      const file = new File([JSON.stringify(data.graph)], "the-list-published-changes.json", { type: "application/json" });
      setTarget("new");
      readFiles([file], "Shifting Ground · The List", "new");
    } catch (cause) {
      setBusy("");
      setError(cause instanceof Error ? cause.message : "Could not retrieve The List's public changes.");
    }
  }
  function readPasted() {
    const source=pasted.trim();
    if(!source)return;
    if(source.length>8_000_000){
      setError("That paste is too large. Save it as a file and drop it here instead.");return;
    }
    const isJson=/^[\[{]/.test(source);
    const lines=source.split(/\r?\n/).slice(0,20);
    // Headings may sit below a title, so look for at least two lines that split into columns.
    const table=/[\t,;]/.test(lines[0])||lines.filter(l=>(l.match(/[\t,;]/g)?.length??0)>=2).length>=2;
    if(!isJson && (!/[\r\n]/.test(source)||!table)){
      setError("Paste a table with a heading row and at least one data row, or paste JSON. Free-form documents aren't supported here yet.");
      return;
    }
    const name=isJson?"pasted-data.json":source.includes("\t")?"pasted-data.tsv":"pasted-data.csv";
    readFiles([new File([source],name,{type:isJson?"application/json":"text/plain"})],"Pasted data");
  }
  const onDrop = (event: DragEvent) => { event.preventDefault(); setDragging(false); readFiles(Array.from(event.dataTransfer.files)); };

  /* ---- 2. Plan ------------------------------------------------------------ */
  const update = (name: string, change: Partial<Plan>) => setPlans(p => ({ ...p, [name]: { ...p[name], ...change } }));
  function chooseHeadings(name: string, row: number) {
    send({ kind: "headings", id: ++request.current, table: name, row }, "Reading the table again…", m => {
      if (m.kind !== "table") return;
      setTables(all => all.map(t => t.name === name ? m.table : t));
      // Column choices belong to the old headings.
      update(name, { match: 0, labelColumn: "", type: "", without: [] });
      setReport(null);
    });
  }
  function readBlanks(name: string, columns: string[]) {
    // The box changes at once; the table follows when it has been read again.
    setTables(all => all.map(t => t.name === name ? { ...t, sameAsAbove: t.sameAsAbove.map(s => ({ ...s, on: columns.includes(s.column) })) } : t));
    send({ kind: "blanks", id: ++request.current, table: name, columns }, "Reading the table again…", m => {
      if (m.kind !== "table") return;
      setTables(all => all.map(t => t.name === name ? m.table : t));
      // Filled-in cells can change what the table is taken to be; keep the name and type the person chose.
      update(name, { match: 0, without: [] });
      setReport(null);
    });
  }
  function readDates(name: string, order: DateOrder) {
    const show = (dates: TableInfo["dates"]) => setTables(all => all.map(t => t.name === name ? { ...t, dates } : t));
    const now = tables.find(t => t.name === name)?.dates;
    if (now) show({ ...now, order, how: "chosen" });
    send({ kind: "dates", id: ++request.current, table: name, order }, "Reading the dates again…", m => {
      if (m.kind !== "dates") return;
      show(m.dates);
      setReport(null);
    });
  }
  const chosen = tables.filter(t => plans[t.name]?.include);
  // In a standalone links table, endpoints explicitly named by the source
  // become sparse records, not identities inferred from thin air.
  const mentionedOnly = chosen.length>0 && chosen.every(t=>plans[t.name].use==="records" &&
    shapeOf(t,plans[t.name]).records.length===0 && shapeOf(t,plans[t.name]).links.length>0);
  const anyRecords = mentionedOnly || chosen.some(t => plans[t.name].use === "records" &&
    shapeOf(t, plans[t.name]).records.length > 0) ||
    maps.some(m => m.include && m.nodes > 0) || (target === "add" && !!base?.nodes.length);
  function preview() {
    const baseGraph = target === "add" ? base : null;
    send({ kind: "apply", id: ++request.current, base: baseGraph, title: title.trim() || "New map", maps: maps.filter(m => m.include).map(m => m.file),
      plans: chosen.map(t => ({ table: t.name, shape: shapeOf(t, plans[t.name]), use: plans[t.name].use })) },
    "Reading every row…", m => {
      if (m.kind !== "result") return;
      setReport(m.report); setMerge(new Set()); setConsent(false); setExactNote(""); setPhase("review");
    });
  }

  /* ---- 3. Review ---------------------------------------------------------- */
  function lookUpExact() {
    send({ kind: "exact", id: ++request.current }, "Looking up postcodes…", m => {
      if (m.kind !== "exact-done" || !report) return;
      setReport({ ...report, places: m.places });
      setExactNote(m.failed ?? ("Placed " + count(m.found, "record") + " at their postcode" +
        (m.asked > m.found ? "; " + count(m.asked - m.found, "postcode") + " not found and left as before." : ".")));
      setConsent(false);
    });
  }
  function finish() {
    const ticked = sameName.filter(c => merge.has(c.a + "\u0000" + c.b)).map(c => [c.a, c.b] as const);
    send({ kind: "finish", id: ++request.current }, "Saving…", async m => {
      if (m.kind !== "graph") return;
      // Combining is a change beside the imported records, so it can be undone.
      const labels = new Map(ticked.length ? m.graph.nodes.map(n => [n.id, n.label]) : []);
      const edits = mergePairs(ticked, id => labels.get(id) ?? id, editor, "Ticked as the same when the data was added");
      setBusy("Saving in this browser…");
      const t = report?.totals;
      const parts = t ? [t.newRecords ? count(t.newRecords, "new record") : "", t.filledIn ? t.filledIn.toLocaleString("en-GB") + " filled in" : "",
        t.newLinks ? count(t.newLinks, "new recorded link") : "", ticked.length ? count(ticked.length, "pair") + " combined" : ""].filter(Boolean) : [];
      const summary = (parts.length ? parts.join(", ") + ". " : "") + "Every record keeps a receipt for its source rows.";
      if (target==="new" && !starter && onPreview) {
        setBusy("");
        // The map is explored and edited first; no graph or change history is
        // persisted until the person explicitly chooses Keep this map.
        onPreview(m.graph,title.trim()||"New map",summary.charAt(0).toUpperCase()+summary.slice(1),edits);
        return;
      }
      const saved = await onCommit(m.graph, target, title.trim() || "New map", summary.charAt(0).toUpperCase() + summary.slice(1), edits);
      setBusy("");
      if (saved !== true) setError(saved + " Your files are still open here.");
    });
  }

  const steps: [Phase, string][] = [["choose", "Files"], ["plan", "Adjust reading"], ["review", "See result"]];
  const stepIndex = steps.findIndex(s => s[0] === phase);
  const sameName = useMemo(() => unansweredPairs(report?.sameName ?? [], target === "add" ? answers : NO_ANSWERS), [report, target, answers]);
  const places = report?.places;
  const approxCount = places ? (places.placed["postcode sector"] ?? 0) + (places.placed["postcode district"] ?? 0) : 0;
  const exactCount = places?.placed.postcode ?? 0;
  const toLookUp = places?.postcodesToLookUp.length ?? 0;
  const omittedRows = report?.tables.reduce((total,table)=>total+
    table.skipped.reduce((sum,skip)=>sum+(skip.reason==="Blank row"?0:skip.count),0),0)??0;
  const exactRepeats = report?.tables.reduce((n,t)=>n+t.exactRepeats,0)??0;
  const carried = report?.tables.flatMap(t=>t.sameAsAbove)??[];
  const unsure = chosen.flatMap(t=>t.sameAsAbove.filter(s=>!s.on).map(s=>s.column));
  const unclearDates = report?.tables.filter(t=>t.dates&&(t.dates.how==="assumed"||t.dates.how==="mixed"))??[];
  const repeatedNames = (report?.tables.flatMap(t=>t.repeatedNames)??[]).sort((a,b)=>b.records-a.records);
  const addedByType = useMemo(() => {
    const m = new Map<NodeType, number>();
    for (const t of report?.tables ?? []) for (const [k, v] of Object.entries(t.added)) m.set(k as NodeType, (m.get(k as NodeType) ?? 0) + (v ?? 0));
    return [...m].sort((a, b) => b[1] - a[1]);
  }, [report]);

  return <main className="ml-atlas ml-add" data-theme={theme}>
    <header className="ml-home-header ml-add-header">
      <Wordmark/>
      <span className="ml-add-title">Add data{target === "add" && canAddToBase ? <> to <strong>{baseTitle}</strong></> : null}</span>
      <div className="ml-home-header-actions">
        <span className="ml-local"><i aria-hidden="true"/>Read in this browser</span>
        <ThemeButton theme={theme} onChange={chooseTheme}/>
        <button type="button" className="ml-quiet" onClick={onClose}>Close</button>
      </div>
    </header>

    <div className="ml-add-body">
      <ol className="ml-add-steps" aria-label="Steps">
        {steps.map(([id, label], i) => <li key={id} aria-current={i === stepIndex ? "step" : undefined} className={i < stepIndex ? "is-done" : ""}>
          {i < stepIndex ? <button type="button" onClick={() => setPhase(id)} disabled={!!busy}><b>{i + 1}</b>{label}</button>
            : <span><b>{i + 1}</b>{label}</span>}</li>)}
      </ol>

      {error && <p className="ml-add-error" role="alert">{error}<button type="button" onClick={() => setError("")} aria-label="Dismiss">×</button></p>}
      {busy && <p className="ml-add-busy" role="status"><span className="ml-add-spinner" aria-hidden="true"/>{busy}</p>}

      {phase === "choose" && <section className="ml-add-choose" aria-labelledby="add-h">
        <div className="ml-add-intro">
          <p className="ml-start-eyebrow">{intent === "the-list" ? "A live source · The List" : intent === "funding" ? "Grants and funders" : "Your records, any shape"}</p>
          <h1 id="add-h" ref={heading} tabIndex={-1}>{intent === "the-list" ? "Shifting Ground" : intent === "funding" ? "Bring in grants data" : "Bring in your data"}</h1>
          <p className="ml-add-lede">{intent === "the-list"
            ? "Explore approved or confirmed funding changes collected by The List. See funders, dates, classifications and original sources together, and review the complete map before saving it."
            : "Add one file or several at once. Mossy works out what each table is, joins them on registered numbers and other identifiers, and shows you what will change before anything is saved."}</p>
        </div>
        {intent === "the-list" && <section className="ml-add-try ml-the-list-intro" aria-label="Import published funding changes">
          <h2 className="ml-section-title">Shifting Ground · published funding changes</h2>
          <p>Load the current public, reviewed changes from <a href="https://the-list.uk" target="_blank" rel="noreferrer">The List</a>.
            Each change keeps its original publication and supporting evidence link where available.</p>
          <button type="button" className="ml-primary" onClick={() => void tryTheList()} disabled={!!busy}>
            Load public changes from The List →</button>
          <p className="ml-small">© The List · CC BY-NC. This is an exploratory transformation, not a record of grants awarded,
            proven impacts or funder collaboration. Changes in reporting coverage may affect apparent trends.</p>
          <p className="ml-small">The public API is read via Mossy's server. Your saved atlas stays in your browser; import again to
            get a fresh copy. No private submissions or personal contact details are included.</p>
        </section>}
        <label className={"ml-add-drop" + (dragging ? " is-over" : "")} onDragOver={e => { e.preventDefault(); setDragging(true); }}
          onDragLeave={() => setDragging(false)} onDrop={onDrop}>
          <input type="file" multiple accept=".csv,.tsv,.txt,.json,.xlsx,text/csv,application/json" className="ml-visually-hidden"
            onChange={e => { readFiles(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ""; }}/>
          <svg viewBox="0 0 64 48" aria-hidden="true"><path d="M10 38L22 14L34 30L42 22L54 38Z" className="ml-add-drop-wash"/>
            <circle cx="22" cy="14" r="4" className="ml-sk-org"/><rect x="38.5" y="18.5" width="7" height="7" rx="1.4" className="ml-sk-project"/>
            <path d="M22 14Q34 8 42 22" className="ml-sk-ink"/></svg>
          <strong>Drop files here, or choose files</strong>
          <small>CSV, tab-separated text, Excel (.xlsx) or JSON · several at once is fine</small>
        </label>
        <details className="ml-add-knows">
          <summary>Or paste rows or JSON</summary>
          <label className="ml-add-field" htmlFor="ml-add-pasted-data">
            <span>Paste a table copied from a spreadsheet, CSV or JSON</span>
          </label>
          <textarea id="ml-add-pasted-data" rows={5} value={pasted}
            placeholder={"Name,Theme\nFood club,Food\nRepair shed,Climate"}
            onChange={e=>setPasted(e.target.value)} />
          <p className="ml-small">Include the header row. Mossy reads this in your browser.
            For free-form reports, notes and transcripts, source-grounded extraction is still being developed.</p>
          <button type="button" className="ml-quiet" onClick={readPasted} disabled={!!busy||!pasted.trim()}>
            Explore pasted data →</button>
        </details>
        <details className="ml-add-knows">
          <summary>Formats Mossy understands</summary>
          <h2 className="ml-section-title">Recognised straight away</h2>
          <ul>
            <li><TypeMark type="funder"/><span><strong>360Giving grants</strong><small>From GrantNav or a funder&rsquo;s own file, CSV or JSON</small></span></li>
            <li><TypeMark type="organisation"/><span><strong>Charity Commission register</strong><small>The register, trustees, &lsquo;what and who&rsquo; and areas of operation tables</small></span></li>
            <li><TypeMark type="organisation"/><span><strong>Companies House</strong><small>Free company data or an advanced search download</small></span></li>
            <li><TypeMark type="project"/><span><strong>Kumu</strong><small>Excel export with Elements and Connections, or a JSON blueprint</small></span></li>
            <li><TypeMark type="other"/><span><strong>Any other spreadsheet</strong><small>A row per organisation, project or person, or a row per link</small></span></li>
          </ul>
          <p className="ml-small">Very large register files (hundreds of megabytes) are read in passes and only rows about your
            records are kept.</p>
        </details>
        <div className="ml-add-try">
          <button type="button" className="ml-quiet" onClick={() => void trySamples()} disabled={!!busy}>Try it with sample files</button>
          <button type="button" className="ml-quiet" onClick={() => void trySamples(["kumu-systems-map.json"], "Invented systems map")} disabled={!!busy}>
            Try a cause-and-effect map</button>
          <span className="ml-small">Small files in these formats. Every name and number in them is invented.</span>
        </div>
        {intent === "funding" && onLargeFunding && <p className="ml-small ml-add-legacy">More than 100,000 grants in one file?
          <button type="button" className="ml-link-button" onClick={onLargeFunding}>Use the complete funding explorer</button></p>}
        <p className="ml-start-privacy">{intent === "the-list" ? "Public records are fetched through Mossy; the atlas you save stays in this browser." : "Nothing is uploaded. Files are read on this device and saved only in this browser."}</p>
      </section>}

      {phase === "plan" && <section className="ml-add-stack" aria-labelledby="plan-h">
        <div className="ml-add-intro">
          <h1 id="plan-h" ref={heading} tabIndex={-1}>Here's how Mossy read your data</h1>
          <p className="ml-add-lede">Mossy has proposed what each file contains. Review the summary, change anything that looks wrong, then see the actual records before saving.</p>
        </div>
        <div className="ml-add-understanding" aria-label="How files were recognised">
          {tables.map(t=>{
            const plan=plans[t.name];
            const match=t.matches[plan?.match??0];
            return <div className="ml-add-understanding-row" key={t.name}>
              <strong>{t.name}</strong>
              <span>{match?.shape.each??"Mossy needs your help reading this table."}</span>
              {t.above.length>0&&<span>Its headings are on row {t.headingRow}. Above them: “{t.above[0]}”{t.above.length>1?" and more":""}.</span>}
              {t.carried>0&&<span>{count(t.carried,"cell")} left out in the file {t.carried===1?"is":"are"} read as the same as the row above
                {t.sameAsAbove.some(s=>s.on)&&<> (blanks in {t.sameAsAbove.filter(s=>s.on).map(s=>"“"+s.column+"”").join(" and ")})</>}.</span>}
              {t.sameAsAbove.some(s=>!s.on)&&<span>Some cells in “{t.sameAsAbove.find(s=>!s.on)!.column}” are blank. If they mean “same as above”, say so below.</span>}
              {(!match?.builtIn||match.missing.length>0)&&<em>Interpretation needs checking</em>}
            </div>;
          })}
          {maps.map(m=><div className="ml-add-understanding-row" key={m.file}>
            <strong>{m.title}</strong><span>{m.nodes} records and {m.edges} relationships in a Mossy map.</span>
          </div>)}
        </div>
        <button className="ml-quiet ml-add-adjust-toggle" type="button" aria-expanded={showTechnical}
          onClick={()=>setShowTechnical(v=>!v)}>
          {showTechnical?"Hide detailed mapping settings":"Adjust how Mossy reads your files"} →
        </button>
        {problems.length > 0 && <ul className="ml-add-problems">{problems.map(p => <li key={p.file}><strong>{p.file}</strong> {p.message}</li>)}</ul>}
        {maps.map(m => <article key={m.file} className="ml-add-table">
          <header><label className="ml-add-include"><input type="checkbox" checked={m.include}
            onChange={e => setMaps(all => all.map(x => x.file === m.file ? { ...x, include: e.target.checked } : x))}/>
            <span><strong>{m.title}</strong><small className="ml-mono">{m.file} · Mossy map · {count(m.nodes, "record")} · {count(m.edges, "link")}</small></span></label></header>
          <p className="ml-add-each">Its records and links are added as they are; anything already present is left alone.</p>
        </article>)}
        {showTechnical && tables.map(t => {
          const plan = plans[t.name];
          if (!plan) return null;
          const match = t.matches[plan.match];
          const shape = shapeOf(t, plan);
          const used = new Set([...JSON.stringify(shape).matchAll(/\{([^}]+)\}/g)].flatMap(x => x[1].split("|").map(s => s.trim().toLowerCase())));
          const columns = t.headings.filter(h => used.has(h.toLowerCase())).slice(0, 6);
          const shown = columns.length ? columns : t.headings.slice(0, 6);
          return <article key={t.name} className={"ml-add-table" + (plan.include ? "" : " is-off")}>
            <header>
              <label className="ml-add-include"><input type="checkbox" checked={plan.include} onChange={e => update(t.name, { include: e.target.checked })}/>
                <span><strong>{t.name}</strong>
                  <small className="ml-mono">{t.rows === null ? "large file" : count(t.rows, "row")} · {bytes(t.bytes)} · {t.format.toUpperCase()}</small></span></label>
              {match && <span className={"ml-add-badge" + (match.builtIn ? "" : " ml-add-badge--pencil")}>{match.builtIn ? "Recognised" : "Suggested"}</span>}
            </header>
            {plan.include && match && <div className="ml-add-grid">
              <div className="ml-add-read">
                <label className="ml-add-field"><span>Read as</span>
                  <select value={plan.match} onChange={e => update(t.name, { match: Number(e.target.value), labelColumn: "", type: "", without: [] })}>
                    {t.matches.map((m, i) => <option key={i} value={i}>{m.builtIn ? m.shape.name : "Suggested: " + m.shape.name.toLowerCase()}</option>)}
                  </select></label>
                <p className="ml-add-each">{shape.each}</p>
                {shape.about && <p className="ml-small">{shape.about}</p>}
                {!match.builtIn && shape.records.length > 0 && <div className="ml-add-adjust">
                  <label className="ml-add-field"><span>Name column</span>
                    <select value={plan.labelColumn || (shape.records[0].label.match(/^\{([^}|]+)\}$/)?.[1] ?? "")}
                      onChange={e => update(t.name, { labelColumn: e.target.value })}>
                      {!/^\{[^}|]+\}$/.test(shape.records[0].label) && !plan.labelColumn &&
                        <option value="">{shape.records[0].label.replace(/[{}]/g, "").replace(" · ", " and ").split("|")[0]}</option>}
                      {t.headings.map(h => <option key={h} value={h}>{h}</option>)}</select></label>
                  {!/\{/.test(shape.records[0].type) && <label className="ml-add-field"><span>Each row is</span>
                    <select value={plan.type || shape.records[0].type} onChange={e => update(t.name, { type: e.target.value as NodeType })}>
                      {TYPES.map(x => <option key={x} value={x}>{TYPE_LABEL[x].toLowerCase()}</option>)}</select></label>}
                </div>}
                {t.openingRows.length > 1 && (!match.builtIn || t.above.length > 0) && <label className="ml-add-field"><span>Headings are on</span>
                  <select value={t.headingRow ?? ""} disabled={!!busy} onChange={e => chooseHeadings(t.name, Number(e.target.value))}>
                    {t.openingRows.map(r => <option key={r.n} value={r.n}>Row {r.n}: {r.text}</option>)}</select></label>}
                {t.dates && (shape.links.length > 0 || shape.records.some(r => r.grant || r.fields === "row")) && <label className="ml-add-field">
                  <span>{t.dates.how === "mixed" ? "Dates are written both ways. Read the unclear ones with" : t.dates.how === "assumed" ? "Dates don't say which comes first. Read them with" : "Dates have"}</span>
                  <select value={t.dates.order} onChange={e => readDates(t.name, e.target.value as DateOrder)}>
                    {(["dmy", "mdy"] as const).map(o => <option key={o} value={o}>{o === "dmy" ? "The day first" : "The month first"}: {t.dates!.example} is {inWords(t.dates!.example, o)}</option>)}</select></label>}
                {t.sameAsAbove.map(s => <label key={s.column} className="ml-add-include">
                  <input type="checkbox" checked={s.on} onChange={e => readBlanks(t.name, t.sameAsAbove
                    .filter(x => x.column === s.column ? e.target.checked : x.on).map(x => x.column))}/>
                  <span>Blank cells in “{s.column}” mean the same as the row above</span></label>)}
                {!match.builtIn && match.shape.records.filter(r => r.list || r.marks).map(r => <label key={r.key} className="ml-add-include">
                  <input type="checkbox" checked={!plan.without.includes(r.key)} onChange={e => update(t.name, { without: e.target.checked
                    ? plan.without.filter(x => x !== r.key) : [...plan.without, r.key] })}/>
                  <span>{r.marks ? "Connect to the " + r.marks.length + " ticked columns: " + r.marks.slice(0, 3).join(", ") + (r.marks.length > 3 ? "…" : "")
                    : "Connect to the names in “" + r.label.replace(/[{}]/g, "") + "”"}</span></label>)}
                {match.missing.length > 0 && <p className="ml-add-warn">Some of the columns this reading expects are missing:
                  {" " + match.missing.map(x => x.replace(/[{}]/g, "").split("|")[0]).join(", ")}.</p>}
                {NAMES_PEOPLE.has(shape.id) && <p className="ml-add-warn">These rows name individuals. Add them only if you need them,
                  and keep the map private.</p>}
              </div>
              <fieldset className="ml-add-use">
                <legend className="ml-visually-hidden">How to use {t.name}</legend>
                <label className={plan.use === "records" ? "is-on" : ""}><input type="radio" name={"use-" + t.name} checked={plan.use === "records"}
                  disabled={t.large} onChange={() => update(t.name, { use: "records" })}/>
                  <span><strong>Add as records</strong><small>Every row, as new records and links</small></span></label>
                <label className={plan.use === "fill" ? "is-on" : ""}><input type="radio" name={"use-" + t.name} checked={plan.use === "fill"}
                  onChange={() => update(t.name, { use: "fill" })}/>
                  <span><strong>Fill in</strong><small>Only rows about records you already have</small></span></label>
                {t.large && <p className="ml-small">Large file: it is used to fill in, reading only the rows about your records.</p>}
              </fieldset>
            </div>}
            {plan.include && t.sample.length > 0 && <details className="ml-add-sample"><summary>First rows</summary>
              <div className="ml-add-sample-scroll"><table><thead><tr>{shown.map(h => <th key={h} scope="col">{h}</th>)}</tr></thead>
                <tbody>{t.sample.slice(0, 4).map((row, i) => <tr key={i}>{shown.map(h => <td key={h}>{row[t.headings.indexOf(h)] ?? ""}</td>)}</tr>)}</tbody>
              </table></div></details>}
          </article>;
        })}
        <div className="ml-add-target">
          <h2 className="ml-section-title">Where it goes</h2>
          <div className="ml-add-target-options" role="radiogroup" aria-label="Where to add">
            <label className={target === "add" ? "is-on" : ""}><input type="radio" name="target" checked={target === "add"} disabled={!canAddToBase}
              onChange={() => setTarget("add")}/>
              <span><strong>Add to {baseTitle}</strong><small>{canAddToBase ? "Joins with the " + count(base?.nodes.length ?? 0, "record") + " already there"
                : "This map holds a complete funding dataset and cannot be added to here"}</small></span></label>
            <label className={target === "new" ? "is-on" : ""}><input type="radio" name="target" checked={target === "new"} onChange={() => setTarget("new")}/>
              <span><strong>Create a new map</strong><small>Your other maps are left as they are</small></span></label>
          </div>
          {target === "new" && <label className="ml-add-field ml-add-name"><span>Map name</span>
            <input value={title} maxLength={100} onChange={e => setTitle(e.target.value)}/></label>}
        </div>
        <div className="ml-add-actions">
          <button type="button" className="ml-quiet" onClick={() => setPhase("choose")} disabled={!!busy}>← Choose different files</button>
          <button type="button" className="ml-primary" onClick={preview} disabled={!!busy || (!chosen.length && !maps.some(m => m.include)) || !anyRecords}>
            Check what this adds →</button>
        </div>
        {!anyRecords && chosen.length > 0 && <p className="ml-small ml-add-right" role="alert">
          Mossy hasn't found a usable set of records or relationships in the selected files.
          Try another reading or include a table with names of things or links between them.
        </p>}
      </section>}

      {phase === "review" && report && <section className="ml-add-stack" aria-labelledby="review-h">
        <div className="ml-add-intro">
          <h1 id="review-h" ref={heading} tabIndex={-1}>Ready to explore</h1>
          <p className="ml-add-lede">Mossy has found the records and relationships in your files. {target === "add"
            ? <>Nothing has changed in <strong>{baseTitle}</strong> yet.</>
            : <>Nothing has been saved yet. Open the map to explore what you brought in.</>}</p>
          {target === "new" && <label className="ml-add-field ml-add-name"><span>Give your map a name</span>
            <input aria-label="Map name" value={title} maxLength={100} onChange={e => setTitle(e.target.value)}/></label>}
          {mentionedOnly&&report.totals.newRecords>0&&<p className="ml-add-warn" role="note">
            These names were mentioned as endpoints of relationships in your file. Mossy has drawn them as
            minimal records so you can see the connections. Their identities and types have not been verified;
            you can add details and correct them after importing.
          </p>}
          {tables.some(t=>!t.matches[plans[t.name]?.match ?? 0]?.builtIn) && <p className="ml-add-warn">
            Mossy has suggested how to read some of these files from their headings. Check the interpretations below;
            you can change them before saving.</p>}
        </div>
        <div className="ml-add-totals ml-add-totals--simple">
          {report.totals.newRecords>0&&<div><strong>{report.totals.newRecords.toLocaleString("en-GB")}</strong><span>records found</span></div>}
          {report.totals.newLinks>0&&<div><strong>{report.totals.newLinks.toLocaleString("en-GB")}</strong><span>recorded connections</span></div>}
          {report.totals.filledIn>0&&<div><strong>{report.totals.filledIn.toLocaleString("en-GB")}</strong><span>existing records updated</span></div>}
          {sameName.length>0&&<div><strong>{sameName.length.toLocaleString("en-GB")}</strong><span>possible duplicates</span></div>}
        </div>
        {addedByType.length > 0 && <ul className="ml-add-types">{addedByType.map(([type, n]) =>
          <li key={type}><TypeMark type={type}/>{n.toLocaleString("en-GB")} {(n === 1 ? TYPE_LABEL[type] : TYPE_PLURAL[type]).toLowerCase()}</li>)}</ul>}

        {omittedRows>0&&<p className="ml-add-warn" role="note">
          {omittedRows.toLocaleString("en-GB")} source {omittedRows===1?"row was":"rows were"} not included.
          Check “How Mossy understood your files” to see why before saving.
        </p>}
        {repeatedNames.length>0&&<p className="ml-add-warn" role="note">
          “{repeatedNames[0].label}” names {repeatedNames[0].records.toLocaleString("en-GB")} rows with different details
          {repeatedNames.length>1&&<>, and other names repeat too</>}. Mossy kept each row as its own record so nothing is lost.
          If that column isn’t what each row is about, change how Mossy understood the file.
        </p>}
        {carried.length>0&&<p className="ml-add-warn" role="note">
          Some cells were left out, so Mossy read them as the same as the row above: {carried.map(c=>"“"+c.column+"” in "+count(c.rows,"row")).join(", ")}.
          If a blank means something else, go back and change how the file is read.</p>}
        {unsure.length>0&&<p className="ml-add-warn" role="note">
          Some cells in {unsure.map(c=>"“"+c+"”").join(" and ")} are blank. Mossy left them blank.
          If they mean “same as above”, go back and change how the file is read.</p>}
        {unclearDates.map(t=><p className="ml-add-warn" role="note" key={t.table}>
          {t.dates!.how==="mixed"?"Some dates in “"+t.table+"” put the day first and some the month.":"Nothing in “"+t.table+"” shows whether its dates put the day or the month first."} Mossy
          read {t.dates!.example} as {inWords(t.dates!.example,t.dates!.order)}. If that's wrong, go back and change how the file is read.</p>)}
        {exactRepeats>0&&<p className="ml-add-warn" role="note">
          {exactRepeats===1?"1 row is an exact repeat":exactRepeats.toLocaleString("en-GB")+" rows are exact repeats"} of another and will be shown once.
          If they are separate events or payments, add a reference column to the file so Mossy can tell them apart.
        </p>}
        {report.tables.some(t=>t.unresolvedLinks>0)&&<p className="ml-add-warn" role="alert">
          Some recorded relationships could not be matched to a record. They will not appear as lines.
          Check “How Mossy understood your files” before you open the map.
        </p>}
        {sameName.length>0&&<p className="ml-add-warn" role="note">
          {sameName.length===1?"1 pair shares":sameName.length.toLocaleString("en-GB")+" pairs share"} a name but have no matching identifier.
          They will remain separate unless you choose to combine them below.
        </p>}
        <div className="ml-add-actions ml-add-actions--preview">
          <button type="button" className="ml-primary" onClick={finish}
            disabled={!!busy || (report.totals.newRecords + report.totals.filledIn + report.totals.newLinks === 0 && !report.mapsAdded)}>
            {target==="add"?"Add and explore": "Preview my map"} →
          </button>
          <button type="button" className="ml-link-button" onClick={()=>setPhase("plan")} disabled={!!busy}>
            Change how Mossy understood my files
          </button>
        </div>
        <p className="ml-small">{target==="new" && !starter
          ? "Nothing is saved yet. Explore and correct the map first, then choose Keep this map when you're happy."
          : "This adds the records to your existing saved map. You can inspect and edit their sources afterwards."}</p>
        <details className="ml-add-interpretation">
          <summary>How Mossy understood your files</summary>
          <p className="ml-small">The details below show which files contributed records,
            what Mossy matched, and which places could be mapped. Original source records remain available afterwards.</p>
        <div className="ml-add-review-grid">
          <section className="ml-add-panel">
            <h2 className="ml-section-title">File by file</h2>
            <ul className="ml-add-ledger">{report.tables.map(t => <li key={t.table}>
              <div className="ml-add-ledger-head"><strong>{t.table}</strong><span className="ml-mono">{t.shape} · {t.use === "fill" ? "fill in" : "add"}</span></div>
              <p>Used {t.used.toLocaleString("en-GB")} of {count(t.rows, "row")}
                {Object.keys(t.added).length > 0 && <> · added {Object.entries(t.added).map(([k, v]) => v + " " + ((v === 1 ? TYPE_LABEL : TYPE_PLURAL)[k as NodeType]).toLowerCase()).join(", ")}</>}
                {t.filledIn > 0 && <> · filled in {count(t.filledIn, "record")}</>}
                {t.links > 0 && <> · {count(t.links, "link")}</>}</p>
              {(tables.find(x => x.name === t.table)?.above.length ?? 0) > 0 && <p className="ml-small">Headings read from row {tables.find(x => x.name === t.table)!.headingRow}.
                Above them, and not used: {tables.find(x => x.name === t.table)!.above.map(x => "“" + x + "”").join(", ")}</p>}
              {tables.find(x => x.name === t.table)?.encoding === "windows-1252" && <p className="ml-small">Saved as older Windows text rather than UTF-8.
                Check that accented letters look right.</p>}
              {t.skipped.length > 0 && <ul className="ml-add-skips">{t.skipped.map(s => <li key={s.reason}>{s.reason} · {s.count.toLocaleString("en-GB")}</li>)}</ul>}
              {t.exactRepeats + t.sharedIdentifier + t.unnamedRows + t.continued + t.sameAsAbove.length > 0 && <ul className="ml-add-skips">
                {t.sameAsAbove.map(s => <li key={s.column}>Left-out “{s.column}” read as the same as the row above · {s.rows.toLocaleString("en-GB")}</li>)}
                {t.continued > 0 && <li>Went on describing the record named above them, so added to it · {t.continued.toLocaleString("en-GB")}</li>}
                {t.exactRepeats > 0 && <li>Exact repeats of another row, shown once · {t.exactRepeats.toLocaleString("en-GB")}</li>}
                {t.sharedIdentifier > 0 && <li>Combined with a row that has the same identifier; its details are kept as evidence · {t.sharedIdentifier.toLocaleString("en-GB")}</li>}
                {t.unnamedRows > 0 && <li>Main name was blank, so only the other names in the row were used · {t.unnamedRows.toLocaleString("en-GB")}</li>}</ul>}
              {t.repeatedNames.length > 0 && <p className="ml-small">Kept as separate records: {t.repeatedNames.map(x => "“" + x.label + "” (" + x.records.toLocaleString("en-GB") + ")").join(", ")}</p>}
              {t.unresolvedLinks > 0 && <p className="ml-add-warn">{count(t.unresolvedLinks, "link")} could not be joined: the record named at one end
                was not found, or more than one record has that name or ID.</p>}
            </li>)}
              {report.mapsAdded > 0 && <li><div className="ml-add-ledger-head"><strong>{count(report.mapsAdded, "Mossy map")}</strong></div>
                <p>Records and links added as they were.</p></li>}</ul>
          </section>

          <section className="ml-add-panel">
            <h2 className="ml-section-title"><span className="ml-key-ink"/>Joined on identifiers</h2>
            {report.joins.length ? <ul className="ml-add-joins">{report.joins.slice(0, 8).map(j => <li key={j.text}>
              <span>{j.text}</span><b>{j.count.toLocaleString("en-GB")}</b></li>)}</ul>
              : <p className="ml-small">No records were matched across files. Records only join when they share a registered number or other identifier.</p>}
            <p className="ml-small">Matched by registered charity number, company number or 360Giving org-id. Never by name alone.</p>
          </section>
        </div>

        </details>
        {sameName.length > 0 && <section className="ml-add-panel ml-add-same">
          <h2 className="ml-section-title"><span className="ml-key-pencil"/>Same name, no shared identifier</h2>
          <p className="ml-small">These may be the same organisation recorded twice, or two different ones. Tick only the pairs you know are the same;
            the rest stay separate, and you can undo it in the map.</p>
          <ul>{sameName.slice(0, 60).map(c => {
            const key = c.a + "\u0000" + c.b;
            return <li key={key}><label>
              <input type="checkbox" checked={merge.has(key)} onChange={e => setMerge(s => { const n = new Set(s); if (e.target.checked) n.add(key); else n.delete(key); return n; })}/>
              <span><strong>{c.aLabel === c.label ? c.label : c.aLabel + " and " + c.label}</strong>
                <small><TypeMark type={(c.aType || "other") as NodeType}/>{c.aSource}{c.aIds.length ? " · " + c.aIds.map(describeIdentifier).join(", ") : " · no identifier"}</small>
                <small><TypeMark type={(c.bType || "other") as NodeType}/>{c.bSource}{c.bIds.length ? " · " + c.bIds.map(describeIdentifier).join(", ") : " · no identifier"}</small></span>
              <em>{merge.has(key) ? "Will be combined" : "Kept separate"}</em></label></li>;
          })}</ul>
          {sameName.length > 60 && <p className="ml-small">{sameName.length - 60} more pairs are kept separate; review them in the map later.</p>}
        </section>}

        <details className="ml-add-interpretation ml-add-interpretation--places">
          <summary>Places, source notes and individual records</summary>
        {places && <section className="ml-add-panel ml-add-places">
          <h2 className="ml-section-title">Places</h2>
          <ul className="ml-add-placecounts">
            <li><span className="ml-add-dot"/><b>{places.recorded.toLocaleString("en-GB")}</b> from coordinates in the source</li>
            {exactCount > 0 && <li><span className="ml-add-dot ml-add-dot--hollow"/><b>{exactCount.toLocaleString("en-GB")}</b> at their postcode</li>}
            <li><span className="ml-add-dot ml-add-dot--hollow"/><b>{approxCount.toLocaleString("en-GB")}</b> approximately, at the middle of their postcode area</li>
            {places.notFound.length > 0 && <li><span className="ml-add-dot ml-add-dot--none"/><b>{places.notFound.length.toLocaleString("en-GB")}</b> with a postcode that could not be placed</li>}
            <li><span className="ml-add-dot ml-add-dot--none"/><b>{places.noPlace.toLocaleString("en-GB")}</b> with no place; listed in the margin of the map, not guessed</li>
          </ul>
          {toLookUp > 0 && !consent && <button type="button" className="ml-quiet" onClick={() => setConsent(true)} disabled={!!busy}>
            Look up {count(toLookUp, "postcode")} exactly…</button>}
          {consent && <div className="ml-add-consent" role="group" aria-label="Exact postcode lookup">
            <p><strong>This sends {count(toLookUp, "postcode")} to postcodes.io</strong>, a free public lookup service. Only the postcodes
              are sent, not names or anything else. Do this only if you are comfortable with them leaving this device.</p>
            <div className="ml-add-actions"><button type="button" className="ml-quiet" onClick={() => setConsent(false)}>Cancel</button>
              <button type="button" className="ml-solid" onClick={lookUpExact} disabled={!!busy}>Send postcodes and place exactly</button></div>
          </div>}
          {exactNote && <p className="ml-small" role="status">{exactNote}</p>}
          <p className="ml-add-attribution">{ATTRIBUTION}</p>
        </section>}

        {report.added.length > 0 && <details className="ml-add-panel ml-add-newlist"><summary>New records · first {Math.min(report.added.length, 60)}</summary>
          <ul>{report.added.slice(0, 60).map(n => <li key={n.id}><TypeMark type={n.type as NodeType}/>{n.label}</li>)}</ul></details>}
        </details>

        <div className="ml-add-actions">
          <button type="button" className="ml-quiet" onClick={() => setPhase("plan")} disabled={!!busy}>← Change how files are read or where they go</button>
          <span className="ml-small">Want to check something first? Open “How Mossy understood your files” above.</span>
        </div>
      </section>}
    </div>
  </main>;
}
