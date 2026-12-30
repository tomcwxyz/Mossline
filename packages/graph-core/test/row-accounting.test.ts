import test from "node:test";
import assert from "node:assert/strict";
import { applyEdits, applySources, emptyEdits, mergePairs, readDelimited, recordEdit, recogniseTable, type GraphDocument, type PlannedTable } from "../src/index.ts";
import { fundingFlows } from "../src/field-atlas.ts";

/* Every file here is invented. The promise under test: no source row disappears without being said. */
const plan = (name: string, text: string): PlannedTable => {
  const table = readDelimited(name, text);
  return { table, shape: recogniseTable(table)[0].shape, use: "records" };
};
const read = (files: Record<string, string>, base: GraphDocument | null = null) =>
  applySources(Object.entries(files).map(([n, t]) => plan(n, t)), base);
const labels = (g: GraphDocument) => g.nodes.map(n => n.label).sort();
/** Every row is used or skipped with a reason. */
const accounted = (r: ReturnType<typeof read>) => {
  for (const t of r.tables) assert.equal(t.used + t.skipped.reduce((n, s) => n + s.count, 0), t.rows, t.table);
};

test("ledger rows sharing a date stay separate payments", () => {
  const r = read({ "ledger.csv": "Date,Supplier,Gross\n01/04/2024,Acorn,120\n02/05/2024,Acorn,300\n02/05/2024,Acorn Ltd,96" });
  const payments = r.graph.nodes.filter(n => n.properties?.Gross);
  assert.deepEqual(payments.map(n => n.properties!.Gross).sort(), ["120", "300", "96"]);
  assert.equal(new Set(payments.map(n => n.id)).size, 3);
  accounted(r);
});

test("two people with one name are not joined, and the person is told", () => {
  const r = read({ "staff.csv": "Name,Organisation\nSam Smith,Riverside\nSam Smith,Green Lanes" });
  assert.equal(r.graph.nodes.filter(n => n.label === "Sam Smith").length, 2);
  assert.equal(r.graph.edges.length, 2);
  assert.equal(new Set(r.graph.edges.map(e => e.source)).size, 2, "each keeps their own organisation");
  assert.deepEqual(r.tables[0].repeatedNames, [{ label: "Sam Smith", records: 2 }]);
});

test("grants with the same title and no reference stay separate awards", () => {
  const r = read({ "g.csv": "Funder,Recipient,Title,Amount,Date\nMoor Fund,Riverside,Core costs,500,2025-01-01\nMoor Fund,Eastway,Core costs,900,2025-02-01" });
  const flows = fundingFlows(r.graph);
  assert.deepEqual(flows.map(f => f.amount).sort(), [500, 900]);
  assert.equal(r.graph.nodes.filter(n => n.label === "Moor Fund").length, 1, "a funder named on several rows is still one record");
});

test("files that both number their rows 1, 2, 3 are not fused", () => {
  const r = read({ "people.csv": "ID,Name\n1,Amara\n2,Jo", "projects.csv": "ID,Project\n1,Pocket Parks\n2,Kitchen" });
  assert.deepEqual(labels(r.graph), ["Amara", "Jo", "Kitchen", "Pocket Parks"]);
});

test("a file's own ID still joins its rows to another file when the name agrees", () => {
  const r = read({ "a.csv": "ID,Organisation\nR1,Riverside", "b.csv": "ID,Organisation,Notes\nR1,Riverside,Open Saturdays" });
  assert.equal(r.graph.nodes.length, 1);
  assert.equal(r.graph.nodes[0].receipts!.length, 2);
});

test("links to an ID used for different things in two files are reported, not guessed", () => {
  const r = read({ "people.csv": "ID,Name\n1,Amara\n2,Jo", "projects.csv": "ID,Project\n1,Parks\n2,Kitchen", "links.csv": "From,To\n1,2" });
  assert.equal(r.graph.edges.length, 0);
  assert.equal(r.tables[2].unresolvedLinks, 1);
});

test("exact repeats are kept once and counted; rows sharing a registered number are counted too", () => {
  const again = read({ "l.csv": "Name,Notes\nAda,x\nAda,x\nBo,y" });
  assert.deepEqual(labels(again.graph), ["Ada", "Bo"]);
  assert.equal(again.tables[0].exactRepeats, 1);
  assert.equal(again.graph.nodes.find(n => n.label === "Ada")!.receipts!.length, 2, "both rows remain as evidence");
  const same = read({ "c.csv": "Organisation,Charity Number,Notes\nFell Garden,1990005,x\nFell Garden Trust,1990005,y" });
  assert.equal(same.graph.nodes.length, 1);
  assert.equal(same.tables[0].sharedIdentifier, 1);
  assert.equal(same.graph.nodes[0].receipts![1].fields!.Notes, "y");
  accounted(again); accounted(same);
});

test("a project listed once per partner is one project with several links", () => {
  const r = read({ "p.csv": "Project,Organisation\nWarm Meals,Northfield\nWarm Meals,Eastside" });
  assert.deepEqual(labels(r.graph), ["Eastside", "Northfield", "Warm Meals"]);
  assert.equal(r.graph.edges.length, 2);
});

test("a partner column joins the one row about that organisation, but never picks between two", () => {
  const one = read({ "o.csv": "Project,Organisation,Notes\nMeals,Riverside,a\nBikes,Riverside,b" });
  assert.equal(one.graph.nodes.filter(n => n.label === "Riverside").length, 1);
});

test("rows without a name, and blank rows, are counted with a reason", () => {
  const r = read({ "b.csv": "Name,Notes\nAda,x\n,important note\n," });
  accounted(r);
  assert.deepEqual(r.tables[0].skipped, [{ reason: "No name in the “Name” column", count: 1 }, { reason: "Blank row", count: 1 }]);
  const partial = read({ "p.csv": "Project,Organisation,Notes\nParks,,worth keeping" });
  assert.equal(partial.tables[0].unnamedRows, 1);
});

test("adding the same file again changes nothing, even with repeated names", () => {
  const files = { "staff.csv": "Name,Role\nSam Smith,Cook\nSam Smith,Driver\nSam Smith," };
  const first = read(files);
  assert.equal(first.graph.nodes.length, 3);
  const second = read(files, first.graph);
  assert.equal(second.totals.newRecords, 0);
  assert.equal(second.graph.nodes.length, 3);
  const changed = read({ "staff.csv": "Name,Role\nSam Smith,Cook\nSam Smith,Driver\nSam Smith,\nSam Smith,Manager" }, first.graph);
  assert.equal(changed.totals.newRecords, 1);
});

test("a different file of the same kind does not join the map by name", () => {
  const base = read({ "north.csv": "Name,Role\nSam Smith,Cook" }).graph;
  const r = read({ "south.csv": "Name,Role\nSam Smith,Driver" }, base);
  assert.equal(r.graph.nodes.length, 2);
});

test("combining two records by hand keeps both rows' values as evidence", () => {
  const g = read({ "o.csv": "Organisation,Contact\nRiverside,Amara\nRiverside,Jo" });
  assert.equal(g.graph.nodes.length, 2);
  const [pair] = g.sameName;
  const merged = applyEdits(g.graph, mergePairs([[pair.a, pair.b]], id => id, "Sam").reduce(recordEdit, emptyEdits())).graph;
  assert.equal(merged.nodes.length, 1);
  assert.deepEqual(merged.nodes[0].receipts!.map(r => r.fields?.Contact).filter(Boolean), ["Jo"]);
  assert.equal(g.graph.nodes.length, 2, "the imported records are untouched");
  assert.equal(merged.nodes[0].properties!.Contact, "Amara");
});

test("a column repeating one label thousands of times stays quick and does not flood the duplicates list", () => {
  const rows = Array.from({ length: 5000 }, (_, i) => "Dalston," + i).join("\n");
  const started = performance.now();
  const r = read({ "long.csv": "Ward,Value\n" + rows });
  assert.equal(r.graph.nodes.length, 5000);
  assert.equal(r.sameName.length, 0);
  assert.deepEqual(r.tables[0].repeatedNames, [{ label: "Dalston", records: 5000 }]);
  assert.ok(performance.now() - started < 5000);
});

test("adding the same file again recognises one name in two roles", () => {
  const files = { "g.csv": "Funder,Recipient,Title,Amount,Date\nRiverside,Eastway,Core costs,500,2025-01-01\nMoor Fund,Riverside,Kit,900,2025-02-01" };
  const first = read(files), again = read(files, first.graph);
  assert.equal(again.totals.newRecords, 0);
  assert.equal(again.graph.nodes.length, first.graph.nodes.length);
  assert.equal(again.graph.edges.length, first.graph.edges.length);
});

test("adding a long file with one repeated label again stays quick", () => {
  const files = { "long.csv": "Ward,Value\n" + Array.from({ length: 5000 }, (_, i) => "Dalston," + i).join("\n") };
  const first = read(files);
  const started = performance.now();
  assert.equal(read(files, first.graph).totals.newRecords, 0);
  assert.ok(performance.now() - started < 3000, Math.round(performance.now() - started) + " ms");
});
