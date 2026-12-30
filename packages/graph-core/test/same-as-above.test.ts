import test from "node:test";
import assert from "node:assert/strict";
import { applySources, fillFromAbove, proposeReading, readDelimited, recogniseTable, sameAsAbove, withHeadingRow, type SourceTable } from "../src/index";

/** Every name here is invented. */
const read = (csv: string, name = "sheet.csv") => readDelimited(name, csv);
const load = (table: SourceTable) => applySources([{ table, shape: recogniseTable(table)[0].shape, use: "records" }], null);
const groups = "Team,Project,Lead\nFood,Kitchen,Amara\n,Fridge,Jo\n,Cooking,Sam\nOutdoors,Parks,Lee\n,Bikes,Priya\n";

test("a column written once per group is proposed, and can be turned off", () => {
  const t = read(groups);
  assert.deepEqual(sameAsAbove(t), { blank: ["Team"], maybe: [] });
  assert.deepEqual(proposeReading(t).table.rows.map(r => r[0]), ["Food", "Food", "Food", "Outdoors", "Outdoors"]);
  assert.equal(fillFromAbove(t, []), t, "turned off, the file is read as written");
  assert.deepEqual(t.rows[1], ["", "Fridge", "Jo"], "the file's own cells are never changed");
});
test("ordinary optional columns are not proposed", () => {
  for (const csv of [
    "Name,Email,Town\nAmara,a@example.org,Leeds\nJo,,Hull\nSam,,Leeds\nLee,l@example.org,\n",
    "Ref,Name,Town\nA1,Amara,Leeds\n,Jo,Hull\n,Sam,Leeds\nA2,Lee,Hull\n",
    "Member,Name,Town\nyes,Amara,Leeds\n,Jo,Hull\n,Sam,Leeds\nyes,Lee,Hull\n",
    ",Name,Town\n,Amara,Leeds\n,Jo,Hull\nx,Sam,Leeds\n"
  ]) assert.deepEqual(sameAsAbove(read(csv)), { blank: [], maybe: [] }, csv);
});
test("a column that repeats its names in full is left blank unless the person says otherwise", () => {
  const t = read("Team,Project,Lead\nFood,Kitchen,Amara\nFood,Fridge,Jo\n,Cooking,Sam\nOutdoors,Parks,Lee\n,Bikes,Priya\n");
  assert.deepEqual(sameAsAbove(t), { blank: [], maybe: ["Team"] });
  assert.equal(proposeReading(t).table, t);
});
test("a known layout keeps its blanks", () => {
  const t = read("Identifier,Title,Currency,Amount Awarded,Award Date,Funding Org:Name,Recipient Org:Name\n" +
    "g1,Hall,GBP,10,2024-01-01,Bright Fund,Mill Shed\n,Shed,GBP,20,2024-01-02,Bright Fund,Tide House\n");
  assert.deepEqual([proposeReading(t).blank, proposeReading(t).maybe], [[], []]);
});
test("a blank row or a new outer name stops the repeating", () => {
  const spaced = fillFromAbove(read("Team,Project\nFood,Kitchen\n,Fridge\n,\n,Loose end\n"), ["Team"]);
  assert.deepEqual(spaced.rows.map(r => r[0]), ["Food", "Food", "", ""]);
  const nested = fillFromAbove(read("Town,Group,Thing\nLeeds,Shed,Saws\nHull,,Boats\n,Dock,Ropes\n"), ["Town", "Group"]);
  assert.deepEqual(nested.rows.map(r => r[1]), ["Shed", "", "Dock"]);
});
test("ditto marks repeat in any column, including those copied straight from a spreadsheet", () => {
  const t = read('Name\tTown\tJob\nAmara\tLeeds\tCook\nJo\t"\tDriver\nSam\tditto\t"\nLee\tHull\t"', "pasted.tsv");
  assert.deepEqual(fillFromAbove(t).rows, [["Amara", "Leeds", "Cook"], ["Jo", "Leeds", "Driver"], ["Sam", "Leeds", "Driver"], ["Lee", "Hull", "Driver"]]);
  assert.deepEqual(read('Name\tNote\nAmara\t"two\nlines"\nJo\t""\n', "q.tsv").rows, [["Amara", "two\nlines"], ["Jo", ""]]);
});
test("rows that leave out their record's name go on describing it, with a receipt for each", () => {
  const result = load(proposeReading(read("Organisation,Contact,Role\nMill Shed,Amara,Director\n,Jo,Bookings\nTide House,Sam,Manager\n,Lee,Volunteers\n")).table);
  assert.deepEqual(result.graph.nodes.map(n => n.label), ["Mill Shed", "Tide House"]);
  const [mill] = result.graph.nodes;
  assert.equal(mill.properties!.Contact, "Amara; Jo");
  assert.deepEqual(mill.receipts!.map(r => [r.recordNumber, r.fields!.Contact, r.carried]), [[2, "Amara", undefined], [3, "Jo", ["Organisation"]]]);
  assert.equal(result.tables[0].continued, 2);
  assert.deepEqual(result.tables[0].sameAsAbove, [{ column: "Organisation", rows: 2 }]);
});
test("rows under one date stay separate records", () => {
  const t = fillFromAbove(read("Date,Supplier,Paid\n01/04/2024,Acorn Print,10\n,Fresh Foods,20\n"), ["Date"]);
  assert.equal(load(t).graph.nodes.filter(n => n.properties?.Paid).length, 2);
  const visits = fillFromAbove(read("Date,Who came,Tea\n01/04/2024,Amara,yes\n,Jo,no\n"), ["Date"]);
  assert.equal(load(visits).graph.nodes.length, 2);
  const same = fillFromAbove(read("Supplier,Date,Paid\nAcorn Print,01/04/2024,10\n,01/04/2024,20\n"), ["Supplier"]);
  assert.equal(load(same).graph.nodes.filter(n => n.properties?.Paid).length, 2, "two payments to one supplier on one day");
});
test("choosing another heading row starts again from the file as written", () => {
  const t = read("Report,,\n" + groups);
  assert.equal(withHeadingRow(t, 2).rows[1][0], "");
});
