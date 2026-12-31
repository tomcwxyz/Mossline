import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applySources, findMatches, proposeReading, readDelimited, readJson, readText, readXlsx, recogniseTable,
  type PlannedTable, type SourceTable } from "../src/index";

/**
 * The mess test: every invented messy file in ./mess is read as Mossy would
 * propose, described in plain words, and compared with the `.reads.txt` beside
 * it. See "The mess test" in docs/DATA_IN.md for how to add one.
 */
const folder = join(import.meta.dirname, "mess");
const files = readdirSync(folder).filter(f => !f.endsWith(".reads.txt")).sort();

function open(file: string): SourceTable[] {
  const bytes = new Uint8Array(readFileSync(join(folder, file)));
  if (file.endsWith(".xlsx")) return readXlsx(file, bytes);
  const { text } = readText(bytes);
  if (!file.endsWith(".json")) return [readDelimited(file, text)];
  const read = readJson(file, text);
  assert.equal(read.kind, "tables");
  return read.kind === "tables" ? read.tables : [];
}
function plansFor(tables: SourceTable[]): PlannedTable[] {
  return tables.flatMap(original => {
    const { table } = proposeReading(original), shape = recogniseTable(table)[0]?.shape;
    return shape ? [{ table, shape, use: "records" as const }] : [];
  });
}

function describe(tables: SourceTable[]): string {
  const plans = plansFor(tables), result = applySources(plans, null), out: string[] = [];
  const say = (line = "") => out.push(line);
  tables.forEach(original => {
    const { maybe } = proposeReading(original), plan = plans.find(p => p.table.name === original.name), report = result.tables.find(t => t.table === original.name);
    say("TABLE " + original.name);
    say("Headings, row " + (original.headingRow ?? "none") + ": " + original.headings.join(" | "));
    if (!plan || !report) { say("Not read"); say(); return; }
    say("Read as: " + plan.shape.name + ". " + plan.shape.each);
    for (const s of report.sameAsAbove) say("Same as the row above: " + s.column + ", " + s.rows);
    for (const column of maybe) say("Leaves blank, and says so: " + column);
    say("Rows: " + report.rows + ", used " + report.used);
    if (report.dates) say("Dates: " + (report.dates.order === "dmy" ? "day" : "month") + " first, " + report.dates.how + ", such as " + report.dates.example);
    for (const s of report.skipped) say("Left out: " + s.reason + ", " + s.count);
    for (const [words, n] of [["Exact repeats", report.exactRepeats], ["Combined on an identifier", report.sharedIdentifier],
      ["Added to the record above", report.continued], ["Blank names", report.unnamedRows], ["Links that could not be joined", report.unresolvedLinks]] as const) if (n) say(words + ": " + n);
    for (const r of report.repeatedNames) say("Kept apart: " + r.label + ", " + r.records);
    say();
  });
  const { graph } = result, label = new Map(graph.nodes.map(n => [n.id, n.label]));
  say("RECORDS");
  for (const n of graph.nodes) {
    say(n.label + " (" + n.type + ")" + (n.tags.length ? " #" + n.tags.join(" #") : "") + ", from " +
      (n.receipts ?? []).map(r => "row " + r.recordNumber + (r.carried ? " (" + r.carried.join(", ") + " from above)" : "")).join(", "));
    for (const [k, v] of Object.entries(n.properties ?? {})) say("    " + k + ": " + v);
  }
  say(); say("LINKS");
  for (const e of graph.edges) say(label.get(e.source) + " > " + e.type + " > " + label.get(e.target) +
    (e.properties?.["Date read as"] ? ", " + e.properties["Date read as"] : ""));
  say(); say("ARE THESE THE SAME?");
  for (const g of findMatches(graph).groups) say(g.members.map(m => label.get(m.id)).join(" / "));
  return out.join("\n").trimEnd() + "\n";
}

for (const file of files) {
  test("mess: " + file, () => {
    const expected = join(folder, file + ".reads.txt"), actual = describe(open(file));
    if (process.env.MESS_WRITE) writeFileSync(expected, actual);
    assert.ok(existsSync(expected), "Say what Mossy should make of this file: see “The mess test” in docs/DATA_IN.md");
    assert.equal(actual, readFileSync(expected, "utf8").replace(/\r\n/g, "\n"));
  });
  test("mess: " + file + " accounts for every row and adds nothing the second time", () => {
    const plans = plansFor(open(file)), once = applySources(plans, null);
    for (const t of once.tables) assert.equal(t.used + t.skipped.reduce((n, s) => n + s.count, 0), t.rows, t.table);
    const twice = applySources(plansFor(open(file)), once.graph);
    assert.equal(twice.totals.newRecords, 0);
    assert.equal(twice.totals.newLinks, 0);
    assert.deepEqual(twice.graph.nodes.map(n => [n.id, n.properties]), once.graph.nodes.map(n => [n.id, n.properties]));
  });
}
test("mess: every description still has its file", () => {
  assert.deepEqual(readdirSync(folder).filter(f => f.endsWith(".reads.txt")).map(f => f.replace(/\.reads\.txt$/, "")).sort(), files);
});
