import test from "node:test";
import assert from "node:assert/strict";
import { makeEdit, parseShared } from "@mossline/graph-core";
import { appendMapEdits, EDITS_KEY, readMapEdits, SHARED_EDITS_KEY } from "../src/lib/map-edits-store";

const store = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };
const edit = () => makeEdit({ kind: "merge-nodes", keep: "a", drop: ["b"], labels: ["A", "B"] }, "Sam");
const link = (role: "owner" | "viewer") => ({ id: "s1", role, sourceVersion: 1 });

test("changes are added after the ones a map already has", () => {
  const s = store();
  assert.ok(appendMapEdits(s, "m", [edit()]) && appendMapEdits(s, "m", [edit()]));
  assert.equal(readMapEdits(s, "m").entries.length, 2);
  assert.equal(readMapEdits(s, "other").entries.length, 0);
});

test("on a shared map they wait to be sent, and a viewer's are refused", () => {
  const s = store();
  assert.ok(appendMapEdits(s, "m", [edit()], link("owner")));
  assert.equal(parseShared(JSON.parse(s.m.get(SHARED_EDITS_KEY + "s1")!)).pending.length, 1);
  assert.equal(readMapEdits(s, "m", link("owner")).entries.length, 1);
  assert.equal(appendMapEdits(s, "m", [edit()], link("viewer")), false);
});

test("a change list this version can't read is never written over", () => {
  const s = store(), odd = JSON.stringify({ kind: "mossline-edits", version: 1, entries: [{ op: { kind: "from-the-future" } }] });
  s.m.set(EDITS_KEY + "m", odd);
  assert.equal(appendMapEdits(s, "m", [edit()]), false);
  assert.equal(s.m.get(EDITS_KEY + "m"), odd);
  assert.equal(appendMapEdits({ getItem: () => null, setItem: () => { throw Error("full"); } }, "m", [edit()]), false);
});
