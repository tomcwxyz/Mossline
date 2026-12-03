import {test} from "node:test";
import {strict as assert} from "node:assert";
import {emptyEdits,makeEdit,recordEdit,type GraphDocument} from "@mossline/graph-core";
import {persistPreview} from "../src/lib/keep-preview";

const graph:GraphDocument={version:1,title:"Fictional map",description:"",nodes:[{id:"a",label:"Original",type:"organisation",tags:[]}],edges:[]};
const layer=recordEdit(emptyEdits(),makeEdit({kind:"update-node",id:"a",set:{label:"Changed"},was:{label:"Original"}},"Sam"));
function fixture(){
  const values=new Map([["mossline:edits:v1:old","existing history"]]);
  const graphs=new Map([["old",graph]]);
  const io={
    storage:{setItem:(k:string,v:string)=>{values.set(k,v);},removeItem:(k:string)=>{values.delete(k);}},
    needsFullGraph:()=>true,
    saveGraph:async(id:string,source:GraphDocument)=>{graphs.set(id,source);},
    deleteGraph:async(id:string)=>{graphs.delete(id);},
    commit:(_id:string|undefined)=>false
  };
  return {io,values,graphs};
}

test("a failed large-map Keep rolls back only its new source and edits",async()=>{
  const {io,values,graphs}=fixture();
  const result=await persistPreview(graph,layer,"new",io);
  assert.match(String(result),/preview is still open/);
  assert.deepEqual([...values.keys()],["mossline:edits:v1:old"]);
  assert.deepEqual([...graphs.keys()],["old"]);
  assert.equal(layer.entries.length,1);
});

test("a failed full-graph write rolls back staged edits without touching existing graphs",async()=>{
  const {io,values,graphs}=fixture();
  io.saveGraph=async()=>{throw Error("Storage full");};
  assert.match(String(await persistPreview(graph,layer,"new",io)),/Storage full/);
  assert.deepEqual([...values.keys()],["mossline:edits:v1:old"]);
  assert.deepEqual([...graphs.keys()],["old"]);
});

test("successful Keep retains original source and separate reversible changes",async()=>{
  const {io,values,graphs}=fixture();
  io.commit=id=>{assert.equal(id,"new");assert.equal(graphs.get("new"),graph);return true;};
  assert.equal(await persistPreview(graph,layer,"new",io),true);
  assert.equal(graphs.get("new")?.nodes[0].label,"Original");
  assert.deepEqual(JSON.parse(values.get("mossline:edits:v1:new")!),layer);
});

test("a small map needs no full-graph write; failed Keep removes its staged edits",async()=>{
  const {io,values,graphs}=fixture();
  io.needsFullGraph=()=>false;
  io.commit=id=>{assert.equal(id,undefined);return false;};
  assert.match(String(await persistPreview(graph,layer,"new",io)),/preview is still open/);
  assert.deepEqual([...values.keys()],["mossline:edits:v1:old"]);
  assert.deepEqual([...graphs.keys()],["old"]);
});

test("cleanup failure is disclosed and does not prevent other cleanup",async()=>{
  const {io,values,graphs}=fixture();
  io.storage.removeItem=()=>{throw Error("Blocked");};
  assert.match(String(await persistPreview(graph,layer,"new",io)),/temporary storage could not be cleaned up/);
  assert.deepEqual([...graphs.keys()],["old"]);
  assert.equal(values.get("mossline:edits:v1:old"),"existing history");
});
