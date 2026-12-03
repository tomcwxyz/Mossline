import type {GraphNode} from "@mossline/graph-core";

/** Source-tag co-occurrence, not inferred relationships or exclusive groups.
 * Limit the matrix to the most frequent tags; the underlying records remain intact. */
export function themeOverlap(nodes:readonly GraphNode[],limit=10){
  const counts=new Map<string,number>();
  let multiTagged=0;
  for(const node of nodes){
    const tags=new Set(node.tags.filter(Boolean));
    if(tags.size>1)multiTagged++;
    for(const tag of tags)counts.set(tag,(counts.get(tag)??0)+1);
  }
  const tags=[...counts].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0])).slice(0,limit).map(([name,count])=>({name,count}));
  const index=new Map(tags.map((t,i)=>[t.name,i]));
  const cells=tags.map(()=>tags.map(()=>[] as GraphNode[]));
  for(const node of nodes){
    const ids=[...new Set(node.tags)].flatMap(tag=>index.has(tag)?[index.get(tag)!]:[]).sort((a,b)=>a-b);
    for(let i=0;i<ids.length;i++)for(let j=i;j<ids.length;j++)cells[ids[i]][ids[j]].push(node);
  }
  return {tags,cells,multiTagged,totalTags:counts.size};
}
