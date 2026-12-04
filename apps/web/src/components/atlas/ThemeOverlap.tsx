"use client";
import {useMemo,useState} from "react";
import type {GraphDocument} from "@mossline/graph-core";
import {themeOverlap} from "../../lib/theme-overlap";
import {LINK_INKS,type AtlasTheme} from "./palette";

export function ThemeOverlap({graph,theme,selectedId,onPick}:{graph:GraphDocument;theme:AtlasTheme;selectedId:string|null;onPick:(id:string)=>void}){
  const [focusTag,setFocusTag]=useState("");
  const model=useMemo(()=>themeOverlap(graph.nodes,10,focusTag?[focusTag]:[]),[graph.nodes,focusTag]);
  const [pair,setPair]=useState<[string,string]|null>(null);
  const [showAll,setShowAll]=useState(false);
  const a=pair?model.tags.findIndex(t=>t.name===pair[0]):-1,b=pair?model.tags.findIndex(t=>t.name===pair[1]):-1;
  const records=a>=0&&b>=0?(model.cells[Math.min(a,b)]?.[Math.max(a,b)]??[]):[];
  const max=Math.max(1,...model.cells.flatMap((row,i)=>row.filter((_,j)=>j>i).map(cell=>cell.length)));
  const fmt=(n:number)=>n.toLocaleString("en-GB");
  return <section className="ml-chart-page ml-overlap" aria-label="Theme overlap">
    <div>
      <p className="ml-start-eyebrow">Common ground · recorded source tags</p>
      <h2 className="ml-chart-title">Where themes meet</h2>
      <p className="ml-chart-sub">Each circle counts records tagged with both themes. A record can belong to several themes at once. Sharing a theme is not evidence of a relationship.</p>
    </div>
    <div className="ml-overlap-summary">
      <div><strong>{fmt(model.multiTagged)}</strong><span>records with multiple tags</span></div>
      <div><strong>{fmt(model.totalTags)}</strong><span>source themes in view</span></div>
    </div>
    {model.tags.length===0?<p>No source tags in these records. Try Areas for other ways to group them.</p>:<>
      <p className="ml-chart-sub">Select a circle to see the underlying records. The diagonal shows each theme's total; other circles share a common area scale. {model.totalTags>model.tags.length&&<>Showing {model.tags.length} of {fmt(model.totalTags)} tags{focusTag?" including your chosen theme":" by frequency"}.</>}</p>
      {model.totalTags>model.tags.length&&<label className="ml-overlap-focus"><span>Bring a theme into view</span><select value={model.allTags.some(t=>t.name===focusTag)?focusTag:""} onChange={e=>{setFocusTag(e.target.value);setPair(null);setShowAll(false);}}><option value="">Most frequent themes</option>{[...model.allTags].sort((a,b)=>a.name.localeCompare(b.name)).map(t=><option key={t.name} value={t.name}>{t.name} · {fmt(t.count)}</option>)}</select></label>}
      <div className="ml-overlap-scroll" role="region" aria-label="Scrollable theme overlap matrix" tabIndex={0}>
        <table className="ml-overlap-grid">
          <caption className="ml-visually-hidden">Number of records with each pair of source tags</caption>
          <thead><tr><th scope="col">Theme</th>{model.tags.map(t=><th key={t.name} scope="col">{t.name}</th>)}</tr></thead>
          <tbody>{model.tags.map((tag,i)=><tr key={tag.name}><th scope="row">{tag.name}</th>{model.tags.map((other,j)=>{
            if(j<i)return <td key={other.name} className="is-empty" aria-label="Repeated pair omitted"/>;
            const n=model.cells[i][j].length,self=i===j;
            if(!n)return <td key={other.name}>0</td>;
            const size=self?30:Math.max(6,Math.sqrt(n/max)*34);
            const active=!!pair&&pair.includes(tag.name)&&pair.includes(other.name)&&(self?pair[0]===pair[1]:pair[0]!==pair[1]);
            return <td key={other.name}><button type="button" className="ml-overlap-cell" aria-pressed={active}
              aria-label={self?tag.name+": "+fmt(n)+" records":tag.name+" and "+other.name+": "+fmt(n)+" shared records"}
              onClick={()=>{setPair([tag.name,other.name]);setShowAll(false);}}>
              <i aria-hidden="true" style={{width:size,height:size,background:LINK_INKS[theme][i%LINK_INKS[theme].length]}}/><span>{fmt(n)}</span>
            </button></td>;
          })}</tr>)}</tbody>
        </table>
      </div>
      {pair&&<section className="ml-overlap-records" aria-label="Records in selected theme overlap">
        <h3>{pair[0]===pair[1]?pair[0]:pair.join(" × ")}</h3>
        <p>{fmt(records.length)} matching records in this view</p>
        <ul>{(showAll?records:records.slice(0,20)).map(n=><li key={n.id}><button type="button" aria-pressed={selectedId===n.id} onClick={()=>onPick(n.id)}>{n.label}</button></li>)}</ul>
        {records.length>20&&<button type="button" className="ml-link-button" onClick={()=>setShowAll(v=>!v)}>{showAll?"Show fewer records":"Show all "+fmt(records.length)+" records"}</button>}
      </section>}
    </>}
  </section>;
}
