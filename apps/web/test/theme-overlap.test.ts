import {test} from "node:test";
import {strict as assert} from "node:assert";
import type {GraphNode} from "@mossline/graph-core";
import {themeOverlap} from "../src/lib/theme-overlap";
const n=(id:string,tags:string[])=>({id,label:id,type:"organisation",tags} as GraphNode);
test("counts distinct records in every source-tag pair without inventing links",()=>{
  const result=themeOverlap([n("a",["Food","Health","Food"]),n("b",["Food","Housing"]),n("c",["Food"]),n("d",[])]);
  assert.equal(result.multiTagged,2);
  assert.deepEqual(result.tags.map(t=>[t.name,t.count]),[["Food",3],["Health",1],["Housing",1]]);
  assert.deepEqual(result.cells[0][1].map(n=>n.id),["a"]);
  assert.deepEqual(result.cells[0][2].map(n=>n.id),["b"]);
  assert.equal(result.cells[1][2].length,0);
});
test("limits visible matrix without reducing the reported tag universe",()=>{
  const result=themeOverlap([n("a",["A","B","C"])],2);
  assert.equal(result.totalTags,3);assert.equal(result.tags.length,2);assert.equal(result.multiTagged,1);
});

test("a less frequent theme can be brought into a bounded matrix without losing its real count",()=>{
  const result=themeOverlap([n("a",["A","B","Rare"]),n("b",["A","B"]),n("c",["A"])],2,["Rare"]);
  assert.deepEqual(result.tags.map(t=>t.name),["Rare","A"]);
  assert.equal(result.cells[0][1].length,1);
  assert.equal(result.allTags.length,3);
});
