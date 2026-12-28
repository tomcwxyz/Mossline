import test from "node:test";
import assert from "node:assert/strict";
import { applySources, readDelimited, readText, recogniseTable, TextReader, yearOf, yearSeries, type GraphDocument, type SourceTable } from "../src/index";

/** Grids of ticks, figures by year and older text files. Everything here is invented. */
const load = (name: string, lines: string[], base: GraphDocument | null = null) => {
  const t: SourceTable = readDelimited(name, lines.join("\n"));
  const shape = recogniseTable(t).find(m => !m.builtIn)!.shape;
  return { ...applySources([{ table: t, shape, use: "records" }], base), shape };
};
const labels = (g: GraphDocument) => g.nodes.map(n => n.label).sort();
const linksOf = (g: GraphDocument) => {
  const name = new Map(g.nodes.map(n => [n.id, n.label]));
  return g.edges.map(e => name.get(e.source) + " > " + e.type + " > " + name.get(e.target)).sort();
};

test("accented letters survive older Windows text, UTF-16 and UTF-8", () => {
  const latin = Uint8Array.from("Organisation;Stadt\nCaf\u00e9 Zukunft;K\u00f6ln\n", c => c.charCodeAt(0));
  assert.deepEqual([readText(latin).encoding, readText(latin).text.includes("Café Zukunft;Köln")], ["windows-1252", true]);
  // Curly quotes and the euro sign are where Windows text differs from Latin-1.
  assert.equal(readText(Uint8Array.of(0x93, 0x41, 0x94, 0x80)).text, "“A”€");
  const wide = "Name\tTown\nCafé\tKöln\n";
  const le = new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(wide, "utf16le")]));
  assert.deepEqual(readText(le), { text: wide, encoding: "utf-16le" });
  assert.deepEqual(readText(new TextEncoder().encode(wide)), { text: wide, encoding: "utf-8" });
  assert.equal(readText(new Uint8Array(0)).text, "");
});

test("one damaged letter does not change how a good UTF-8 file is read", () => {
  const bytes = new Uint8Array([...new TextEncoder().encode("Café, Köln, Łódź "), 0xff]);
  const r = readText(bytes);
  assert.equal(r.encoding, "utf-8");
  assert.ok(r.text.startsWith("Café, Köln, Łódź "));
});

test("text read in small pieces is the same as text read whole", () => {
  const plain = "Name\n" + "x".repeat(20) + "Café 🌱 Łódź\n";
  const latin = Uint8Array.from("Name\nplain first\nCaf\u00e9 M\u00fcller\n", c => c.charCodeAt(0));
  const wide = new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(plain, "utf16le")]));
  for (const bytes of [new TextEncoder().encode(plain), latin, wide]) for (const size of [1, 2, 3, 5, 7]) {
    const reader = new TextReader(); let text = "";
    for (let i = 0; i < bytes.length; i += size) text += reader.read(bytes.subarray(i, i + size));
    assert.equal(text + reader.read(new Uint8Array(0), true), readText(bytes).text, reader.encoding + " in pieces of " + size);
  }
});

test("an attendance grid links each person to what they came to", () => {
  const { graph, tables } = load("attendance.csv", ["Name,Launch Jan,Workshop Feb,Showcase Apr", "Amara Okafor,x,x,", "Jo Pell,,X,apologies", "Sam Idris,x,,✓", "Total,2,2,1"]);
  assert.deepEqual(labels(graph), ["Amara Okafor", "Jo Pell", "Launch Jan", "Sam Idris", "Showcase Apr", "Workshop Feb"]);
  assert.deepEqual(linksOf(graph), ["Amara Okafor > attended > Launch Jan", "Amara Okafor > attended > Workshop Feb", "Jo Pell > attended > Workshop Feb",
    "Sam Idris > attended > Launch Jan", "Sam Idris > attended > Showcase Apr"]);
  assert.equal(graph.edges.find(e => e.properties?.["Showcase Apr"])?.properties?.["Showcase Apr"], "✓");
  assert.ok(graph.edges.every(e => !e.inferred));
  assert.equal(tables[0].skipped[0].reason, "A total, not a record");
});

test("a grid that does not say attendance makes no claim about it", () => {
  assert.ok(linksOf(load("skills.csv", ["Name,Design,Finance", "Jo,x,", "Sam,x,x"]).graph).every(l => l.includes("> ticked for >")));
});

test("a who-works-with-whom grid links the rows to each other", () => {
  const { graph } = load("network.csv", ["Organisation,Mill Shed,Tide House,New Loom", "Mill Shed,x,x,", "Tide House,x,x,", "New Loom,,x,x"]);
  assert.deepEqual(labels(graph), ["Mill Shed", "New Loom", "Tide House"]);
  assert.deepEqual(linksOf(graph), ["Mill Shed > ticked for > Tide House", "New Loom > ticked for > Tide House", "Tide House > ticked for > Mill Shed"]);
});

test("yes and no answers on a form are not a grid", () => {
  const form = load("members.csv", ["Name,Town,Email,Newsletter,Gift aid,Volunteer", "Jo,Leeds,jo@example.org,Yes,No,Yes", "Sam,Hull,sam@example.org,No,Yes,Yes"]);
  assert.deepEqual(labels(form.graph), ["Jo", "Sam"]);
  const one = load("one.csv", ["Name,Town,Active", "Jo,Leeds,x", "Sam,Hull,"]);
  assert.deepEqual(labels(one.graph), ["Jo", "Sam"]);
  const grid = load("sessions.csv", ["Name,Week 1,Week 2,Week 3,Week 4", "Jo,1,0,1,1", "Sam,0,1,1,0"]);
  assert.equal(grid.graph.edges.length, 5);
});

test("yearly figures join an area to what was measured", () => {
  const { graph, tables, shape } = load("wards.csv", ["Ward,Indicator,2019,2020,2021,2022", "Dalston,Children in low income families (%),31.2,33.0,..,30.8",
    "Dalston,Residents,\"9,100\",\"9,250\",\"9,300\",\"9,280\"", "Harringay,Residents,8000,8100,8200,8300"]);
  assert.equal(shape.name, "Figures by year");
  assert.deepEqual(labels(graph), ["Children in low income families (%)", "Dalston", "Harringay", "Residents"]);
  assert.equal(graph.nodes.find(n => n.label === "Dalston")?.type, "place");
  assert.equal(tables[0].links, 3);
  const dalston = yearSeries(graph, graph.nodes.find(n => n.label === "Dalston")!);
  assert.deepEqual(dalston.map(s => s.name), ["Children in low income families (%)", "Residents"]);
  assert.deepEqual(dalston[0].points.map(p => [p.year, p.value]), [[2019, 31.2], [2020, 33], [2021, null], [2022, 30.8]], "a missing year is a gap, not a zero");
  assert.equal(dalston[1].points[0].value, 9100);
  assert.deepEqual(yearSeries(graph, graph.nodes.find(n => n.label === "Residents")!).map(s => s.name), ["Dalston", "Harringay"]);
});

test("a row with figures but no name is counted, not lost quietly", () => {
  const { tables } = load("wards.csv", ["Ward,Indicator,2019,2020", "Dalston,Residents,1,2", ",Homes,3,4"]);
  assert.equal(tables[0].unnamedRows, 1);
});

test("yearly columns without a measure stay on the record", () => {
  const { graph } = load("income.csv", ["Organisation,Town,2021/22,2022/23,2023/24", "Mill Shed,Leeds,\"£10,000\",\"£12,500\",£9k", "Tide House,Hull,,,"]);
  const [mill] = yearSeries(graph, graph.nodes.find(n => n.label === "Mill Shed")!);
  assert.deepEqual(mill.points.map(p => [p.label, p.value]), [["2021/22", 10000], ["2022/23", 12500], ["2023/24", null]]);
  assert.equal(mill.points[2].text, "£9k", "a figure that can't be read exactly is shown, not converted");
  assert.deepEqual(yearSeries(graph, graph.nodes.find(n => n.label === "Tide House")!), []);
});

test("only years count as years", () => {
  assert.deepEqual(["2019", "FY2020", "2020/21", "2020-2021", "2019 total", "20190", "1", "Q1 2020"].map(yearOf), [2019, 2020, 2020, 2020, null, null, null, null]);
});

test("adding a grid or yearly file again changes nothing", () => {
  for (const [name, lines] of [["attendance.csv", ["Name,Jan,Feb", "Jo,x,x", "Sam,,x"]], ["wards.csv", ["Ward,Indicator,2019,2020", "Dalston,Residents,1,2", "Dalston,Homes,3,4"]]] as [string, string[]][]) {
    const once = load(name, lines).graph, again = load(name, lines, once);
    assert.deepEqual([again.totals.newRecords, again.totals.newLinks], [0, 0], name);
  }
});
