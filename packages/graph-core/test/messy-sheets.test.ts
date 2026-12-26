import test from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import { applySources, findHeadingRow, readDelimited, readHead, readXlsx, recogniseTable, splitNames, streamDelimited, withHeadingRow,
  type GraphDocument, type SourceTable } from "../src/index";

/** Real spreadsheets are rarely a clean table. Every name and number here is invented. */
const suggested = (t: SourceTable) => recogniseTable(t).find(m => !m.builtIn)!.shape;
const load = (t: SourceTable, base: GraphDocument | null = null) => applySources([{ table: t, shape: suggested(t), use: "records" }], base);
const labels = (g: GraphDocument) => g.nodes.map(n => n.label).sort();
const linksOf = (g: GraphDocument) => {
  const name = new Map(g.nodes.map(n => [n.id, n.label]));
  return g.edges.map(e => name.get(e.source) + " > " + e.type + " > " + name.get(e.target)).sort();
};

const REPORT = ["Community Grants Report 2024/25,,,,", "Prepared by the Partnerships Team,,,,", ",,,,", "Organisation,Project,Amount awarded,Date,Ward",
  'Riverside Food Hub,Saturday Kitchen,"£12,500",12/03/2024,Dalston', 'Eastway Youth Project,Street Football,"£8,000",03/04/2024,Hackney Wick',
  "Green Lanes Trust,Pocket Parks,£4.5k,May 2024,Harringay", 'TOTAL,,"£25,000",,', "Source: Partnerships Team records,,,,"].join("\n");

test("headings are found below a title, and row numbers still match the file", () => {
  const t = readDelimited("report.csv", REPORT);
  assert.deepEqual(t.headings, ["Organisation", "Project", "Amount awarded", "Date", "Ward"]);
  assert.equal(t.headingRow, 4);
  assert.equal(t.above?.length, 3);
  const { graph } = load(t);
  assert.equal(graph.nodes.find(n => n.label === "Riverside Food Hub")?.origin?.recordNumber, 5);
});

test("a title line without trailing commas does not hide the real separator", () => {
  for (const d of [",", ";", "\t"]) {
    const t = readDelimited("report.csv", "Members, 2025 (draft)\n\n" + [["Organisation", "Town", "Staff"], ["Mill Shed", "Leeds", "4"], ["Tide House", "Hull", "9"]].map(r => r.join(d)).join("\n"));
    assert.deepEqual(t.headings, ["Organisation", "Town", "Staff"], JSON.stringify(d));
    assert.equal(t.rows.length, 2);
  }
});

test("an ordinary table keeps its first row as headings", () => {
  const first = (rows: string[][]) => assert.equal(findHeadingRow(rows), 0);
  first([["Name", "Type", "Town"], ["A", "Org", "Hull"]]);
  first([["Name"], ["A"], ["B"]]);
  first([["Name", ""], ["Ann", "Director"], ["Bo", "Trustee"]]);
  // Mostly blank headings above rows of figures: the figures are data, not headings.
  first([["Name", "", "", ""], ["A", "1", "2", "3"], ["B", "4", "5", "6"]]);
  // A sparse first record is not a title.
  first([["Name", "Town", "Email", "Phone"], ["A", "", "", ""], ["B", "Hull", "b@example.org", "none"]]);
  first([]);
  const lists = readDelimited("l.csv", "Name,Partners\nA,B; C; D\nE,F; G; H\n");
  assert.deepEqual(lists.headings, ["Name", "Partners"]);
});

test("the person can choose a different heading row, and change back", () => {
  const t = readDelimited("report.csv", REPORT);
  const other = withHeadingRow(t, 1);
  assert.equal(other.headings[0], "Community Grants Report 2024/25");
  assert.equal(other.rows.length, 8);
  const back = withHeadingRow(other, 4);
  assert.deepEqual([back.headings, back.rows, back.firstRecordNumber], [t.headings, t.rows, t.firstRecordNumber]);
});

test("totals and notes under the table are left out, with the reason", () => {
  const { graph, tables } = load(readDelimited("report.csv", REPORT));
  assert.ok(!labels(graph).some(l => /total|source/i.test(l)));
  assert.deepEqual(tables[0].skipped, [{ reason: "A total, not a record", count: 1 }, { reason: "A note, not a record", count: 1 }]);
  assert.equal(tables[0].used, 3);
});

test("something really called Total is kept when its row says more than figures", () => {
  const { graph } = load(readDelimited("t.csv", "Organisation,Town,Staff\nTotal,Leeds,4\nTotal Theatre,,9\nSubtotal,,13\n"));
  assert.deepEqual(labels(graph), ["Total", "Total Theatre"]);
});

test("a cell listing partners becomes one connection per partner", () => {
  const { graph, tables } = load(readDelimited("crm.csv", ["Org Name,Borough,Areas of work,Partner organisations",
    'Riverside Food Hub,Hackney,"Food, Youth","Green Lanes Trust; Hackney Wellbeing Network"',
    'Green Lanes Trust,Haringey,"Environment, Food",', 'Hackney Wellbeing Network,Hackney,Health,"Riverside Food Hub, Eastway Youth Project"',
    "Quiet Corner,Hackney,Food,n/a"].join("\n")));
  // Eastway has no row of its own, so it is a named record and nothing more.
  assert.deepEqual(labels(graph), ["Eastway Youth Project", "Green Lanes Trust", "Hackney Wellbeing Network", "Quiet Corner", "Riverside Food Hub"]);
  assert.deepEqual(linksOf(graph), ["Hackney Wellbeing Network > partner organisations > Eastway Youth Project",
    "Hackney Wellbeing Network > partner organisations > Riverside Food Hub", "Riverside Food Hub > partner organisations > Green Lanes Trust",
    "Riverside Food Hub > partner organisations > Hackney Wellbeing Network"]);
  assert.equal(tables[0].unresolvedLinks, 0);
  assert.ok(graph.edges.every(e => !e.inferred && e.origin?.recordNumber));
  // A record mentioned before its own row still shows its own details.
  const green = graph.nodes.find(n => n.label === "Green Lanes Trust")!;
  assert.equal(green.properties?.Borough, "Haringey");
  assert.equal(green.origin?.recordNumber, 3);
  assert.deepEqual(green.tags, ["Environment", "Food"]);
});

test("names in a list match rows that have their own ID or type", () => {
  const { graph } = load(readDelimited("ids.csv", "ID,Name,Type,Works with\n1,Mill Shed,Organisation,Tide Project\n2,Tide Project,Project,\n"));
  assert.equal(graph.nodes.length, 2);
  assert.deepEqual(linksOf(graph), ["Mill Shed > works with > Tide Project"]);
});

test("a listed name shared by two rows is not guessed", () => {
  const { graph } = load(readDelimited("two.csv", "Organisation,Town,Partners\nMill Shed,Leeds,\nMill Shed,Hull,\nTide House,Hull,Mill Shed\n"));
  assert.equal(graph.nodes.filter(n => n.label === "Mill Shed").length, 3);
  const edge = graph.edges[0], target = graph.nodes.find(n => n.id === edge.target)!;
  assert.equal(target.properties?.Town, undefined);
});

test("who reports to whom, and what depends on what, are directed links", () => {
  const people = load(readDelimited("staff.csv", 'Person,Job title,Reports to\nAmara Okafor,Director,\nJo Pell,Manager,Amara Okafor\nSam Idris,Officer,"Pell, Jo"\n')).graph;
  assert.ok(linksOf(people).includes("Jo Pell > reports to > Amara Okafor"));
  assert.ok(labels(people).includes("Pell, Jo"), "a surname-first name is not cut in two");
  assert.equal(people.edges[0].direction, "directed");
  const tasks = load(readDelimited("tasks.csv", "Task,Owner,Depends on\nBook hall,Amara,\nPrint flyers,Jo,Book hall\n")).graph;
  assert.deepEqual(linksOf(tasks), ["Print flyers > depends on > Book hall"]);
});

test("columns about partners that do not name them are left alone", () => {
  for (const [h, a, b] of [["Number of partners", "3", "4"], ["Partner", "Yes", "No"], ["Partner since", "2019", "2020"], ["Partners", "12", "4"]]) {
    const { graph } = load(readDelimited("p.csv", "Name,Town," + h + "\nMill Shed,Leeds," + a + "\nTide House,Hull," + b + "\n"));
    assert.deepEqual(labels(graph), ["Mill Shed", "Tide House"], h);
  }
});

test("lists are split without cutting names in two", () => {
  const known = new Set(["arts, craft & play", "green lanes trust", "eastway"]);
  assert.deepEqual(splitNames("Arts, Craft & Play", known), ["Arts, Craft & Play"]);
  assert.deepEqual(splitNames("Eastway, Arts, Craft & Play, Mill Shed", known), ["Eastway", "Arts, Craft & Play", "Mill Shed"]);
  assert.deepEqual(splitNames("Green Lanes Trust and Eastway", known), ["Green Lanes Trust", "Eastway"]);
  assert.deepEqual(splitNames("Food and Farming Network", known), ["Food and Farming Network"]);
  assert.deepEqual(splitNames("Acorn Print, Ltd; Arts, Heritage and Us", known), ["Acorn Print, Ltd", "Arts, Heritage and Us"]);
  assert.deepEqual(splitNames("Green Lanes Trust, Eastway; Mill Shed", known), ["Green Lanes Trust", "Eastway", "Mill Shed"]);
  assert.deepEqual(splitNames("Acorn Print, Ltd, Mill Shed", known), ["Acorn Print, Ltd", "Mill Shed"]);
  assert.deepEqual(splitNames("Mill Shed; mill shed; TBC; -", known), ["Mill Shed"]);
});

test("themes separated by commas are split only when the file shows they are lists", () => {
  const tags = (rows: string) => load(readDelimited("t.csv", "Name,Themes\n" + rows)).graph.nodes.flatMap(n => n.tags).sort();
  assert.deepEqual(tags('A,"Food, Youth"\nB,Food\n'), ["Food", "Food", "Youth"]);
  assert.deepEqual(tags('A,"Arts, culture and heritage"\nB,Food\n'), ["Arts, culture and heritage", "Food"]);
});

test("a survey is about the organisation answering, not the time it answered", () => {
  const { graph } = load(readDelimited("survey.csv", ["Timestamp,Which organisation are you from?,Who do you already work with?",
    '2025/01/14 09:12:33,Riverside Food Hub,"Green Lanes Trust, Eastway"', "2025/01/14 10:40:01,Green Lanes Trust,"].join("\n")));
  assert.deepEqual(labels(graph), ["Eastway", "Green Lanes Trust", "Riverside Food Hub"]);
  assert.deepEqual(linksOf(graph), ["Riverside Food Hub > works with > Eastway", "Riverside Food Hub > works with > Green Lanes Trust"]);
});

test("adding a file with lists again changes nothing", () => {
  const t = () => readDelimited("crm.csv", "Organisation,Town,Partners\nMill Shed,Leeds,Tide House; New Loom\nMill Shed,Hull,\nTide House,Hull,Mill Shed\n");
  const once = load(t()).graph, again = load(t(), once);
  assert.equal(again.totals.newRecords, 0);
  assert.equal(again.totals.newLinks, 0);
  assert.equal(again.graph.nodes.length, once.nodes.length);
});

test("a workbook sheet with a title and gaps keeps its own row numbers", () => {
  const row = (r: number, cells: string[]) => `<row r="${r}">` + cells.map((c, i) => `<c r="${"ABC"[i]}${r}" t="inlineStr"><is><t>${c}</t></is></c>`).join("") + "</row>";
  const zip = zipSync({ "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="Members" r:id="r1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/worksheets/sheet1.xml": strToU8("<worksheet>" + row(1, ["Members list"]) + row(3, ["Organisation", "Town", "Staff"]) + row(4, ["Mill Shed", "Leeds", "4"]) + row(7, ["Tide House", "Hull", "9"]) + "</worksheet>") });
  const [t] = readXlsx("members.xlsx", zip);
  assert.equal(t.headingRow, 3);
  assert.deepEqual(load(t).graph.nodes.map(n => n.origin?.recordNumber), [4, 7]);
});

test("a very large file finds the same headings when streamed", async () => {
  async function* chunks() { for (let i = 0; i < REPORT.length; i += 7) yield REPORT.slice(i, i + 7); }
  const head = readHead("report.csv", REPORT + "\n");
  const { table, rowsRead } = await streamDelimited("report.csv", chunks(), row => row[0] === "Green Lanes Trust");
  assert.deepEqual(table.headings, head.headings);
  assert.equal(rowsRead, 5);
  assert.deepEqual(table.recordNumbers, [7]);
});

test("a long file name can still be read", () => {
  const long = "Community partnerships register ".repeat(5) + ".csv";
  assert.equal(load(readDelimited(long, "Organisation,Town\nMill Shed,Leeds\n")).graph.nodes.length, 1);
});
