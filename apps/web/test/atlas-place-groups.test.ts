import {test} from "node:test";
import {strict as assert} from "node:assert";
import type {GraphNode} from "@mossline/graph-core";
import {atlasPlaceGroups} from "../src/lib/atlas-place-groups";
const point=(region:string,lon:number,lat:number,id:string)=>({node:{id,label:id,type:"place",tags:[],region} as GraphNode,lon,lat});
test("local place groups retain source labels and exact counts",()=>{
  const rows=[point("Newcastle",-1.6,54.97,"a"),point("Newcastle",-1.62,54.98,"b"),point("Newcastle",-1.59,54.96,"c"),point("Durham",-1.57,54.77,"d")];
  const groups=atlasPlaceGroups(rows);
  assert.equal(groups.length,1);assert.equal(groups[0].label,"Newcastle");assert.equal(groups[0].count,3);
  assert.ok(Math.abs(groups[0].lat-54.97)<.001);
});
test("dispersed source regions never become a false local hotspot",()=>{
  assert.deepEqual(atlasPlaceGroups([point("UK",-1.6,55,"a"),point("UK",-0.1,51.5,"b"),point("UK",-3.2,56,"c")]),[]);
});
