import {fundingFlows,isRecorded,ownDates,placedCoordinates,recordedYear,standsOut,type AtlasLens,type GraphDocument} from "@mossline/graph-core";
import {spatialConnections} from "./spatial-connections";

export type MossyFinding={
  id:string;heading:string;detail:string;lens:AtlasLens;recordId?:string;label:string;
  /** How many rows are behind this, and what they are called, when they can be opened. */
  rows?:string;
};
export type MossyOverview={
  records:number;relationships:number;findings:MossyFinding[];
  recommended:AtlasLens;missingPlaces:number;noConnections:number;mappedConnections:number;approximatePlaces:number;
};

/**
 * Grounded, deterministic observations on the source graph.
 * This is NOT a language-model answer. Suggestions are named as suggestions;
 * counts only use source-recorded links, dates and locations.
 */
/** The view this data suits best. Skips the closer look, which a large map only needs once. */
export const recommendedLens=(graph:GraphDocument):AtlasLens=>mossyOverview(graph,false).recommended;
export function mossyOverview(graph:GraphDocument,closer=true):MossyOverview {
  const recorded=graph.edges.filter(isRecorded);
  const degree=new Map(graph.nodes.map(n=>[n.id,0]));
  for(const e of recorded){
    degree.set(e.source,(degree.get(e.source)??0)+1);
    if(e.source!==e.target)degree.set(e.target,(degree.get(e.target)??0)+1);
  }
  const placed=graph.nodes.map(node=>({node,position:placedCoordinates(node)})).filter(x=>x.position!==null);
  const located=placed.map(x=>x.node);
  const approximatePlaces=placed.filter(x=>x.position?.approximate).length;
  const spatial=spatialConnections(graph);
  const flows=fundingFlows(graph);
  const own=[...ownDates(graph).dates.values()];
  const years=[...recorded.map(recordedYear).filter((v):v is number=>v!==null),...own.map(d=>d.when.year)];
  const distinctYears=[...new Set(years)].sort((a,b)=>a-b);
  const themes=new Map<string,number>();
  for(const node of graph.nodes)for(const tag of new Set(node.tags)){
    if(tag.trim())themes.set(tag,(themes.get(tag)??0)+1);
  }
  // What is particular to this data comes first; the general pictures below fill in where nothing stands out.
  const findings:MossyFinding[]=(closer?standsOut(graph,flows):[]).map(({id,heading,detail,recordId,name,rows,rowsAre})=>({id,heading,detail,
    rows:rows.length===1?"the "+rowsAre[0]:"the "+rows.length.toLocaleString("en-GB")+" "+rowsAre[1],
    lens:id==="funding"?"funding":id==="time"||id==="change"?"timeline":id==="themes"?"themes":"network",
    ...(recordId?{recordId}:{}),label:id==="time"?"Explore time":id==="change"?"Explore these years":id==="themes"?"Explore themes":"Explore "+name}));
  const missing=(id:string)=>!findings.some(f=>f.id===id);
  if(missing("connections")&&!findings.some(f=>f.recordId)&&recorded.length>=2){
    let top=graph.nodes[0]!;
    for(const n of graph.nodes)if((degree.get(n.id)??0)>(degree.get(top.id)??0))top=n;
    const links=degree.get(top.id)??0;
    findings.push({id:"connections",heading:"A place to start following connections",
      detail:"No one record stands out by its links. "+top.label+" has "+links.toLocaleString("en-GB")+" recorded "+(links===1?"relationship":"relationships")+
        ", as many as any.",
      lens:"network",recordId:top.id,label:"Explore "+top.label});
  }
  if(missing("funding")&&flows.length>=2){
    const valued=flows.filter(f=>f.amount!==null && f.currency);
    const currencies=[...new Set(valued.map(f=>f.currency))];
    const amount=currencies.length===1?valued.reduce((n,f)=>n+(f.amount??0),0):null;
    const note=amount!==null?" "+new Intl.NumberFormat("en-GB",{style:"currency",currency:currencies[0]!,maximumFractionDigits:0}).format(amount)+
      " across "+valued.length+" valued awards.":"";
    findings.push({id:"funding",heading:"A funding picture",
      detail:flows.length+" recorded funding "+(flows.length===1?"relationship":"relationships")+". "+note+
        " Shared funders do not prove that recipients collaborate.",
      lens:"funding",label:"Explore funding"});
  }
  if(located.length>=3){
    findings.push({id:"places",heading:"A picture of where things happen",
      detail:located.length+" of "+graph.nodes.length+" records can be positioned on a map."+
        (spatial.plotted>0?" "+spatial.plotted.toLocaleString("en-GB")+" recorded "+(spatial.plotted===1?"relationship connects":"relationships connect")+" mapped places.":"")+
        (approximatePlaces>0?" "+approximatePlaces+" places are approximate from postcodes.":"")+
        " Missing locations are never guessed from names.",
      lens:"map",label:"Explore places"});
  }
  if(missing("time")&&missing("change")&&distinctYears.length>=2){
    findings.push({id:"time",heading:"A story across time",
      detail:years.length+(own.length?" dated entries are recorded, from ":" recorded relationships carry a year, from ")+distinctYears[0]+" to "+distinctYears[distinctYears.length-1]+
        ". Explore when things were recorded, without inventing missing dates.",
      lens:"timeline",label:"Explore time"});
  }
  const topThemes=[...themes].filter(([,n])=>n>=2).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,2);
  if(missing("themes")&&topThemes.length){
    findings.push({id:"themes",heading:"Themes that recur",
      detail:topThemes.map(([name,count])=>name+" ("+count+")").join(" and ")+
        " appear in the source tags. These are recorded categories, not AI-derived partnerships.",
      lens:"themes",label:"Explore themes"});
  }
  const disconnected=graph.nodes.filter(n=>(degree.get(n.id)??0)===0).length;
  const hasUsefulThemes=topThemes.length>=2 &&
    graph.nodes.filter(node=>node.tags.length>0).length>=Math.ceil(graph.nodes.length*.5);
  const fewRelationships=recorded.length<Math.max(10,Math.ceil(graph.nodes.length*.2));
  const recommended:AtlasLens=flows.length>=8?"funding":
    located.length>=10&&located.length>=Math.ceil(graph.nodes.length*.25)?"map":
    distinctYears.length>=3&&years.length>=Math.max(5,Math.ceil(recorded.length*.6))?"timeline":
    // A plain list of dated rows has little to join up, and its dates are what it says.
    fewRelationships&&own.length>=5&&own.length*2>=graph.nodes.length?"timeline":
    fewRelationships&&hasUsefulThemes?"themes":"network";
  if(!findings.length)findings.push({id:"records",heading:"Start with the records",
    detail:graph.nodes.length+" records were recognised. No source-recorded relationships are available yet. You can browse records or add a connection.",
    lens:"network",label:"Browse and explore"});
  return {records:graph.nodes.length,relationships:recorded.length,
    findings, recommended,missingPlaces:graph.nodes.length-located.length,noConnections:disconnected,
    mappedConnections:spatial.plotted,approximatePlaces};
}
