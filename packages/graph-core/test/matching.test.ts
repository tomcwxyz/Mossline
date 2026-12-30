import test from "node:test";
import assert from "node:assert/strict";
import { applyEdits, applySources, describeEdit, editSchema, emptyEdits, findMatches, followMerged, makeEdit, mergePairs, newStep, newStory, oneLetterApart, parseEdits, readDelimited, recogniseTable, recordEdit, setUndone, unansweredPairs,
  type EditLayer, type EditOp, type GraphDocument, type GraphNode } from "../src/index";

/** Every name here is invented. */
type Given = string | (Partial<GraphNode> & { label: string });
const map = (items: Given[], links: [number, number][] = []): GraphDocument => ({ version: 1, title: "T", description: "",
  nodes: items.map((x, i) => ({ id: "n" + i, type: "organisation" as const, tags: [], ...(typeof x === "string" ? { label: x } : x) })),
  edges: links.map(([a, b], i) => ({ id: "e" + i, source: "n" + a, target: "n" + b, type: "works with" })) });
const asked = (items: Given[], links: [number, number][] = []) => {
  const g = map(items, links), label = new Map(g.nodes.map(n => [n.id, n.label]));
  return findMatches(g).groups.map(x => x.members.map(m => label.get(m.id)!).sort());
};
const why = (a: Given, b: Given) => findMatches(map([a, b])).groups[0]?.members[1].why;
const layer = (...ops: EditOp[]): EditLayer => ops.reduce((l, op) => recordEdit(l, makeEdit(op, "Sam")), emptyEdits());

test("the same name written differently is a question", () => {
  for (const [a, b, reason] of [
    ["Mill Shed", "mill shed", "Same name"], ["Mill Shed", "The Mill Shed Ltd", "Same name, written differently"],
    ["Café Zukunft", "Cafe Zukunft", "Same name, written differently"], ["Tide & Loom", "Tide and Loom", "Same name, written differently"],
    ["St Hilda's Kitchen", "Saint Hildas Kitchen", "Same name, written differently"], ["MillShed Works", "Mill Shed Works", "Same name, written differently"],
    ["Kitchen Tide", "Tide Kitchen", "Same words in a different order"], ["Mill Shed", "Mill Shed Trust", "Same name apart from “Trust”"],
    ["Allendale Larder", "Alendale Larder", "One letter apart: “Allendale” and “Alendale”"], ["Harbour Arts", "Harbuor Arts", "One letter apart: “Harbour” and “Harbuor”"],
    ["New Loom Network", "NLN", "“NLN” fits the initials of the other name"]
  ]) assert.deepEqual(why(a, b), [reason], a + " / " + b);
});

test("names that only look alike are left alone", () => {
  for (const pair of [["Ward 1", "Ward 2"], ["Week 10", "Week 11"], ["St Hilda's School", "St Oswin's School"], ["Leeds North", "Leeds South"],
    ["Harlow Kitchen", "Barlow Kitchen"], ["Tide House", "Tide House Hull"], ["Mill Shed Trust", "Mill Shed Group"], ["12/04/2024", "12/04/2024"],
    ["Arts Hub", "Food Hub"], ["2024", "2024"]]) assert.deepEqual(asked(pair), [], pair.join(" / "));
});

test("a word many names share is not evidence on its own", () => {
  const leeds = ["Leeds Kitchen", "Leeds Arts", "Leeds Rivers", "Leeds Looms"];
  assert.deepEqual(asked(["Leeds", "Leeds Trust", ...leeds]), []);
  assert.deepEqual(asked(["Allendale", "Allendale Trust", ...leeds]), [["Allendale", "Allendale Trust"]]);
});

test("a shared detail backs up a weaker match, and a different one counts against", () => {
  const at = (label: string, Postcode: string, more = {}) => ({ label, properties: { Postcode, ...more } });
  assert.deepEqual(asked([at("Tide House", "HU1 1AA"), at("Tide House Hull", "hu11aa")]), [["Tide House", "Tide House Hull"]]);
  assert.deepEqual(why(at("Mill Shed", "LS1 1AA"), at("Mill Shed", "LS1 1AA")), ["Same name", "Same postcode"]);
  assert.deepEqual(asked([at("Mill Shed", "LS1 1AA"), at("Mill Shed Trust", "HU1 1AA")]), []);
  const same = findMatches(map([at("Mill Shed", "LS1 1AA"), at("Mill Shed", "HU1 1AA")])).groups[0];
  assert.deepEqual(same.members[1].against, ["Different postcode"]);
  assert.deepEqual(asked([at("Mill Shed", "LS1 1AA"), at("River Arts", "LS1 1AA")]), [], "two bodies in one building");
});

test("things known to be different are never asked about", () => {
  assert.deepEqual(asked([{ label: "Mill Shed", identifiers: ["GB-CHC-1"] }, { label: "Mill Shed", identifiers: ["GB-CHC-2"] }]), []);
  assert.equal(asked([{ label: "Mill Shed", identifiers: ["GB-CHC-1"] }, { label: "Mill Shed", identifiers: ["GB-COH-2"] }]).length, 1, "a body can have both numbers");
  assert.deepEqual(asked(["Mill Shed", "Mill Shed Trust"], [[0, 1]]), [], "the source links them to each other");
  assert.deepEqual(asked([{ label: "Dalston", type: "place" }, "Dalston"]), [], "a place is not an organisation");
  assert.equal(asked([{ label: "Mill Shed", type: "funder" }, "Mill Shed"]).length, 1);
});

test("people are only asked about when a contact detail agrees too", () => {
  const p = (label: string, properties = {}) => ({ label, type: "person" as const, properties });
  assert.deepEqual(asked([p("Sam Smith"), p("Sam Smith")]), []);
  assert.equal(asked([p("Sam Smith", { Email: "sam@example.org" }), p("Sam Smith", { Email: "SAM@example.org" })]).length, 1);
  assert.deepEqual(asked([p("Sam Smith", { Postcode: "LS1 1AA" }), p("Sam Smyth", { Postcode: "LS1 1AA" })]), []);
});

test("one question covers several copies, and chains are not followed", () => {
  assert.deepEqual(asked(["Mill Shed", "Mill Shed Ltd", "Mill  Shed"]), [["Mill  Shed", "Mill Shed", "Mill Shed Ltd"]]);
  const chain = findMatches(map(["Mill Shed Trust", "Mill Shed", "Mill Shed Group"])).groups;
  assert.equal(chain.length, 1);
  assert.equal(chain[0].members.length, 2, "Trust and Group each match the plain name but not each other");
});

test("a label on many records is reported, not asked about", () => {
  const r = findMatches(map(Array.from({ length: 30 }, () => "Core costs")));
  assert.deepEqual([r.groups.length, r.tooCommon], [0, [{ label: "Core costs", records: 30 }]]);
});

test("one letter apart", () => {
  assert.deepEqual([["cat", "cut"], ["cat", "cast"], ["cat", "act"], ["cats", "cat"], ["cat", "cat"], ["cat", "dog"], ["cat", "coats"], ["abcd", "badc"]].map(([a, b]) => oneLetterApart(a, b)),
    [true, true, true, true, false, false, false, false]);
});

test("combining keeps every link, value and receipt, and can be undone", () => {
  const g = map([{ label: "Mill Shed", properties: { Town: "Leeds" }, origin: { system: "csv", recordId: "1", fileName: "a.csv", recordNumber: 2 } },
    { label: "Mill Shed Ltd", tags: ["food"], region: "North", properties: { Town: "Bradford", Phone: "1" }, origin: { system: "csv", recordId: "2", fileName: "b.csv", recordNumber: 5 } },
    "Tide House", { label: "Grant", type: "project", properties: { recipientId: "n1" } }], [[1, 2], [0, 2]]);
  const l = layer({ kind: "merge-nodes", keep: "n0", drop: ["n1"], labels: ["Mill Shed", "Mill Shed Ltd"] });
  const r = applyEdits(g, l), one = r.graph.nodes.find(n => n.id === "n0")!;
  assert.equal(r.graph.nodes.length, 3);
  assert.deepEqual([one.properties!.Town, one.properties!.Phone, one.region, one.tags], ["Leeds", "1", "North", ["food"]]);
  assert.deepEqual(one.receipts!.map(x => x.fileName ?? x.system), ["a.csv", "b.csv", "edit"]);
  assert.equal(one.receipts![1].fields!.Town, "Bradford", "the other value is kept as evidence");
  assert.deepEqual(r.graph.edges.map(e => e.source + e.target), ["n0n2", "n0n2"]);
  assert.equal(r.graph.nodes.find(n => n.label === "Grant")!.properties!.recipientId, "n0");
  assert.equal(r.merged.get("n1"), "n0");
  assert.deepEqual(applyEdits(g, setUndone(l, l.entries[0].id, true)).graph, applyEdits(g, emptyEdits()).graph);
  assert.equal(describeEdit(l.entries[0], x => x), "Combined “Mill Shed” and “Mill Shed Ltd” as one record");
  assert.deepEqual(parseEdits(JSON.parse(JSON.stringify(l))), l);
  assert.ok(editSchema.safeParse(l.entries[0]).success);
});

test("answers given in any order by several people come out the same", () => {
  const g = map(["A one", "A two", "A three", "Other"], [[2, 3]]);
  const r = applyEdits(g, layer({ kind: "merge-nodes", keep: "n1", drop: ["n2"], labels: [] }, { kind: "merge-nodes", keep: "n0", drop: ["n1"], labels: [] },
    { kind: "merge-nodes", keep: "n0", drop: ["n2"], labels: [] }, { kind: "add-edge", edge: { id: "new", source: "n2", target: "n3", type: "x" } }));
  assert.deepEqual(r.graph.nodes.map(n => n.id), ["n0", "n3"]);
  assert.deepEqual(r.graph.edges.map(e => e.source), ["n0", "n0"]);
  assert.equal(r.stale.length, 1, "combining what is already combined changes nothing");
});

test("an answer is remembered when the same file is added again", () => {
  const read = (base: GraphDocument | null) => { const t = readDelimited("o.csv", "Organisation,Town\nMill Shed,Leeds\nMill Shed Ltd,Leeds\nTide House,Hull\nTide House Trust,Hull");
    return applySources([{ table: t, shape: recogniseTable(t).find(m => !m.builtIn)!.shape, use: "records" }], base).graph; };
  const first = read(null), groups = findMatches(first).groups;
  assert.equal(groups.length, 2);
  const id = (label: string) => first.nodes.find(n => n.label === label)!.id;
  const l = layer({ kind: "merge-nodes", keep: id("Mill Shed"), drop: [id("Mill Shed Ltd")], labels: [] }, { kind: "keep-apart", ids: [id("Tide House"), id("Tide House Trust")], labels: [] });
  const again = applyEdits(read(first), l);
  assert.equal(again.graph.nodes.length, 3);
  assert.deepEqual(findMatches(again.graph, again.apart).groups, []);
});

test("a large map is checked quickly", () => {
  const items = Array.from({ length: 20000 }, (_, i) => "Tidewater" + i.toString(36).replace(/\d/g, d => "abcdefghij"[+d]) + " " + ["Kitchen", "Arts", "Rivers", "Looms"][i % 4] + " Group");
  const started = performance.now();
  findMatches(map([...items, "Allendale Larder", "Alendale Larder"]));
  const ms = performance.now() - started;
  console.log("  20,000 records in " + Math.round(ms) + " ms");
  assert.ok(ms < 8000);
});

test("pairs ticked while adding data become one change per record", () => {
  const edits = mergePairs([["n0", "n1"], ["n0", "n2"], ["n1", "n2"], ["n3", "n4"]], id => id.toUpperCase(), "Sam", "why");
  assert.deepEqual(edits.map(e => e.op), [{ kind: "merge-nodes", keep: "n0", drop: ["n1", "n2"], labels: ["N0", "N1", "N2"] },
    { kind: "merge-nodes", keep: "n3", drop: ["n4"], labels: ["N3", "N4"] }]);
  const g = map(["A one", "A two", "A three", "B one", "B two"]);
  const r = applyEdits(g, edits.reduce(recordEdit, emptyEdits()));
  assert.deepEqual([r.graph.nodes.map(n => n.id), r.stale.length], [["n0", "n3"], 0]);
  // Joined up late: two groups that a later pair makes one.
  assert.equal(mergePairs([["n0", "n1"], ["n2", "n3"], ["n1", "n3"]], id => id, "Sam").length, 1);
  const many = mergePairs(Array.from({ length: 120 }, (_, i) => ["k", "d" + i] as const), id => id, "Sam");
  assert.ok(many.length === 3 && many.every(e => editSchema.safeParse(e).success));
});

test("a question already answered is not asked again when more data is added", () => {
  const g = map(["A", "B", "C", "D", "New"]);
  const answers = applyEdits(g, layer({ kind: "merge-nodes", keep: "n1", drop: ["n2"], labels: [] }, { kind: "merge-nodes", keep: "n0", drop: ["n1"], labels: [] },
    { kind: "keep-apart", ids: ["n0", "n3"], labels: [] }));
  assert.equal(answers.merged.get("n2"), "n0", "followed to the end");
  const ask = [["n0", "n2"], ["n2", "n3"], ["n0", "n4"], ["n1", "n4"], ["n3", "n4"]].map(([a, b]) => ({ a, b }));
  assert.deepEqual(unansweredPairs(ask, answers), [{ a: "n0", b: "n4" }, { a: "n3", b: "n4" }]);
});

test("a story follows combined records without being rewritten", () => {
  const story = newStory("S"), step = newStep({ lens: "network", record: "n1", funder: "n1" });
  step.marks.push({ id: "r", kind: "ring", targets: ["n0", "n1", "n2"] }, { id: "a", kind: "arrow", targets: ["n0", "n1"] }, { id: "b", kind: "arrow", targets: ["n1", "n2"] },
    { id: "c", kind: "callout", targets: ["n1"], text: "x" });
  step.media.push({ id: "m", kind: "quote", text: "q", who: "w", consent: true, record: "n1" });
  story.steps.push(step, newStep({ lens: "map" }));
  const before = JSON.stringify(story), shown = followMerged(story, new Map([["n1", "n0"]]));
  const [s] = shown.steps;
  assert.deepEqual([s.view.record, s.view.funder, s.media[0].record], ["n0", "n0", "n0"]);
  assert.deepEqual(s.marks.map(m => m.id + ":" + m.targets), ["r:n0,n2", "b:n0,n2", "c:n0"]);
  assert.equal(JSON.stringify(story), before);
  assert.equal(followMerged(story, new Map()), story);
});
