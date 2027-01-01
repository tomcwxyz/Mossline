import test from "node:test";
import assert from "node:assert/strict";
import { applySources, isoDate, ownDates, parseGraphDocument, projectAtlas, readDate, readDelimited, recogniseTable, recordedDate, tableDates, type DateOrder } from "../src/index";

const iso = (v: string, order?: DateOrder) => { const d = readDate(v, order); return d && isoDate(d); };
test("dates as people type them", () => {
  for (const [typed, read] of [["2024-04-01", "2024-04-01"], ["2024-04-01T10:00:00Z", "2024-04-01"], ["2025/01/14 09:12:33", "2025-01-14"], ["1 April 2024", "2024-04-01"],
    ["Mon 1st Apr 2024", "2024-04-01"], ["01-Apr-24", "2024-04-01"], ["April 1, 2024", "2024-04-01"], ["Sept 2024", "2024-09"], ["Apr-24", "2024-04"], ["04/2024", "2024-04"],
    ["25/04/2024", "2024-04-25"], ["04/25/2024", "2024-04-25"], ["25.4.24", "2024-04-25"], ["07/07/2024", "2024-07-07"], ["25/12/1998", "1998-12-25"]] as const) assert.equal(iso(typed), read, typed);
  for (const v of ["", "tbc", "31/02/2024", "13/13/2024", "2024/25", "£1,200", "12", "10/12", "Room 12 2024", "1.2"]) assert.equal(iso(v), null, v);
});
test("a date that could go either way needs an order", () => {
  assert.equal(iso("01/04/2024"), "2024");
  assert.equal(iso("01/04/2024", "dmy"), "2024-04-01");
  assert.equal(iso("01/04/2024", "mdy"), "2024-01-04");
});
const csv = (...dates: string[]) => readDelimited("d.csv", "Date,Supplier,Paid\n" + dates.map((d, i) => d + ",Supplier " + "ABCDEF"[i] + ",10").join("\n") + "\n");
test("the file settles the order when it can", () => {
  const how = (...d: string[]) => { const r = tableDates(csv(...d)); return r && [r.order, r.how]; };
  assert.deepEqual(how("01/04/2024", "25/04/2024"), ["dmy", "shown"]);
  assert.deepEqual(how("04/01/2024", "04/25/2024"), ["mdy", "shown"]);
  assert.deepEqual(how("01/04/2024", "02/04/2024"), ["dmy", "assumed"]);
  assert.deepEqual(how("01/04/2024", "25/04/2024", "04/25/2024"), ["dmy", "mixed"]);
  assert.equal(how("25/04/2024", "2024-04-01"), null, "nothing here is unclear");
  assert.deepEqual(tableDates({ ...csv("01/04/2024"), dateOrder: "mdy" }), { order: "mdy", how: "chosen", example: "01/04/2024" });
});
test("links keep the date as written beside how it was read", () => {
  const table = csv("01/04/2024", "2024-05-02"), shape = recogniseTable(table)[0].shape;
  const read = (order?: DateOrder) => applySources([{ table: { ...table, dateOrder: order }, shape, use: "records" }], null);
  assert.deepEqual(read().graph.edges.map(e => [e.properties!.Date, e.properties!["Date read as"]]), [["01/04/2024", "2024-04-01"], ["2024-05-02", undefined]]);
  assert.deepEqual(read().tables[0].dates, { order: "dmy", how: "assumed", example: "01/04/2024", links: 1 });
  assert.equal(read("mdy").graph.edges[0].properties!["Date read as"], "2024-01-04");
});
test("grants with typed dates get a plain award date and keep the original", () => {
  const table = readDelimited("g.csv", "Funder,Recipient,Amount,Award Date\nBright Fund,Mill Shed,£10,25/04/2024\n");
  const { graph } = applySources([{ table, shape: recogniseTable(table)[0].shape, use: "records" }], null);
  const grant = graph.nodes.find(n => n.properties?.mosslineFundingGrant)!;
  assert.equal(grant.properties!.awardDate, "2024-04-25");
  assert.equal(grant.properties!["Award Date"], "25/04/2024");
});
test("maps made before this show a clear date in full and an unclear one by year", () => {
  assert.deepEqual(recordedDate({ Date: "25/04/2024" }), { year: 2024, month: 4, day: 25 });
  assert.deepEqual(recordedDate({ Date: "01/04/2024" }), { year: 2024 });
  assert.deepEqual(recordedDate({ Date: "Spring 2024" }), { year: 2024 });
  assert.deepEqual(recordedDate({ year: 1999 }), { year: 1999 });
  assert.equal(recordedDate({ Date: "tbc" }), null);
});
test("a plain list keeps its dates on its records, and they filter by year", () => {
  const g = (text: string) => { const table = readDelimited("e.csv", text); return applySources([{ table, shape: recogniseTable(table)[0].shape, use: "records" }], null).graph; };
  const events = g("Event,Event date,Place\nSpring fair,01/04/2024,Mill Shed\nRepair day,25/04/2025,Tide House\nOpen evening,,Mill Shed\n");
  assert.equal(events.edges.length, 0);
  const { dates } = ownDates(events), label = (id: string) => events.nodes.find(n => n.id === id)!.label;
  assert.deepEqual([...dates].map(([id, d]) => [label(id), isoDate(d.when), d.written, d.column]), [["Spring fair", "2024-04-01", "01/04/2024", "Event date"], ["Repair day", "2025-04-25", "25/04/2025", "Event date"]]);
  assert.deepEqual(projectAtlas(events, { fromYear: 2025 }).graph.nodes.map(n => n.label), ["Repair day"]);
  // The link from a row already shows the row's date.
  assert.equal(ownDates(g("Date,Supplier,Amount\n01/04/2024,Acorn Print,£10\n")).dates.size, 0);
  assert.equal(ownDates(g("Funder,Recipient,Amount,Award Date\nBright Fund,Mill Shed,£10,25/04/2024\n")).dates.size, 0);
});
test("a record with several dates is named, not placed", () => {
  const graph = parseGraphDocument({ version: 1, title: "t", edges: [], nodes: [{ id: "a", label: "A", type: "other", tags: [], properties: { Date: "2024-01-02; 2025-03-04" } }] });
  const r = ownDates(graph);
  assert.deepEqual([r.dates.size, r.several], [0, ["a"]]);
});
