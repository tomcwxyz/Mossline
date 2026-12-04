import type {GraphNode} from "@mossline/graph-core";

/** A label for a local concentration of already positioned source records.
 * No coordinates are invented for unplaced records, and widely dispersed
 * region labels are not promoted into a misleading single place. */
export function atlasPlaceGroups(points:readonly {node:GraphNode;lon:number;lat:number}[]){
  const groups=new Map<string,{lon:number;lat:number}[]>();
  for(const p of points){
    const label=p.node.region?.trim();
    if(!label||!Number.isFinite(p.lon)||!Number.isFinite(p.lat))continue;
    const list=groups.get(label)??[];list.push(p);groups.set(label,list);
  }
  return [...groups].flatMap(([label,list])=>{
    if(list.length<3)return [];
    const lon=list.reduce((s,p)=>s+p.lon,0)/list.length,lat=list.reduce((s,p)=>s+p.lat,0)/list.length;
    // Small, local clusters only; account for longitude's latitude dependence.
    const radius=Math.max(...list.map(p=>Math.hypot(p.lat-lat,(p.lon-lon)*Math.cos(lat*Math.PI/180))));
    return radius<=0.3?[{label,lon,lat,count:list.length}]:[];
  }).sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label)).slice(0,30);
}
