import test from "node:test";
import assert from "node:assert/strict";
import { applySources, junctionGroups, moneyIn, parseGraphDocument, readDelimited, recogniseTable, standsOut, type GraphDocument } from "../src/index";

const map = (...files: string[]) => files.reduce<GraphDocument | null>((base, text, i) => {
  const table = readDelimited("f" + i + ".csv", text);
  return applySources([{ table, shape: recogniseTable(table)[0].shape, use: "records" }], base).graph;
}, null)!;
const point = (g: GraphDocument, id: string) => standsOut(g).find(x => x.id === id);

test("money cells are read exactly or not at all", () => {
  for (const [v, n] of [["£1,200.50", 1200.5], ["(50.00)", -50], ["-£5", -5], ["£-5", -5], ["12-", -12], ["GBP 40", 40], ["7", 7], [3.5, 3.5]] as const) assert.equal(moneyIn(v), n, String(v));
  for (const v of ["1,20", "12,50", "1.5k", "tbc", "", "£", "~40", "10 or 20", null]) assert.equal(moneyIn(v), null, String(v));
});
test("the biggest supplier total names its column and what couldn't be read", () => {
  const p = point(map("Date,Supplier,Net,VAT,Gross\n01/04/2024,Acorn Print,£100,£20,£120\n14/04/2024,Fern Foods,£340,£0,£340\n02/05/2024,Acorn Print,£250,£50,£300\n03/05/2024,Tide House,,,tbc\n"), "spending")!;
  assert.equal(p.heading, "Acorn Print has the biggest total of any supplier");
  assert.equal(p.detail, "£420 of £760 (55%) across 2 payments, added up from “Gross”. 1 row has no amount Mossy could read.");
});
test("exact repeats of a row count once, as they do on the map", () => {
  const p = point(map("Date,Supplier,Amount\n01/04/2024,Acorn Print,£10\n01/04/2024,Acorn Print,£10\n02/04/2024,Fern Foods,£15\n03/04/2024,Tide House,£2\n"), "spending")!;
  assert.match(p.heading, /^Fern Foods/);
  assert.match(p.detail, /^£15 of £27 /);
});
test("refunds are taken off, and no share is claimed", () => {
  const p = point(map("Date,Supplier,Amount\n01/04/2024,Acorn Print,£100\n02/04/2024,Acorn Print,(£30)\n03/04/2024,Fern Foods,£20\n"), "spending")!;
  assert.equal(p.detail, "£70 across 2 payments, added up from “Amount”. 1 refund or other minus figure in this data is taken off.");
});
test("a catch-all name is never the biggest supplier, and currencies are not mixed", () => {
  const p = point(map("Date,Supplier,Amount\n01/04/2024,Redacted,£900\n02/04/2024,Acorn Print,£100\n03/04/2024,Fern Foods,£20\n04/04/2024,Quay Works,€5000\n"), "spending")!;
  assert.match(p.heading, /^Acorn Print/);
  assert.match(p.detail, /^£100 of £1,020 \(10%\) across 1 payment, .* “Redacted” has more, but isn't one named supplier\. 1 payment with a different or unclear currency isn't counted\.$/);
});
test("amounts from different kinds of column are not added together", () => {
  const p = point(map("Date,Supplier,Gross\n01/04/2024,Acorn Print,120\n02/04/2024,Fern Foods,20\n03/04/2024,Tide House,20\n", "Date,Supplier,Net\n01/06/2024,Fern Foods,999\n"), "spending")!;
  assert.equal(p.detail, "120 of 160 (75%) across 1 payment, added up from “Gross”. 1 payment from files without a “Gross” column isn't counted.");
});
test("a tie, or a sliver of the whole, doesn't stand out", () => {
  assert.equal(point(map("Date,Supplier,Amount\n01/04/2024,Acorn Print,£10\n02/04/2024,Fern Foods,£10\n03/04/2024,Tide House,£2\n"), "spending"), undefined);
  assert.equal(point(map("Date,Supplier,Amount\n" + Array.from({ length: 90 }, (_, i) => "01/04/2024,Supplier " + i + ",£" + (100 + i)).join("\n")), "spending"), undefined);
});
test("the funder who gave the most", () => {
  const p = point(map("Funder,Recipient,Amount,Award Date\nBright Fund,Mill Shed,£10,2024-04-25\nMoor Fund,Mill Shed,£50,2024-05-25\nMoor Fund,Tide House,£20,2024-05-26\n"), "funding")!;
  assert.deepEqual([p.heading, p.detail], ["Moor Fund gave the most", "£70 of £80 (88%) across 2 funding records."]);
});
const net = (links: [string, string, boolean?][]) => parseGraphDocument({ version: 1, title: "t",
  nodes: [...new Set(links.flatMap(l => [l[0], l[1]]))].map(id => ({ id, label: id.toUpperCase(), type: "organisation", tags: [] })),
  edges: links.map(([source, target, inferred], i) => ({ id: "e" + i, source, target, type: "works with", ...(inferred ? { inferred } : {}) })) });
const ring = (n: string, k: number) => Array.from({ length: k }, (_, i) => [n + i, n + (i + 1) % k] as [string, string]);
test("the only link between two groups, and not when another link exists", () => {
  const g = net([...ring("a", 6), ...ring("b", 5), ["a0", "x"], ["x", "b0"]]);
  assert.deepEqual(junctionGroups(g).map(j => [j.nodeId, j.groupSizes]).sort(), [["a0", [6, 5]], ["b0", [7, 4]], ["x", [6, 5]]]);
  assert.match(point(g, "bridge")!.detail, /^Without it, a group of 6 records and one of 5 would have no recorded connection\./);
  assert.equal(point(net([...ring("a", 6), ...ring("b", 5), ["a0", "x"], ["x", "b0"], ["a3", "b3"]]), "bridge"), undefined);
  assert.ok(point(net([...ring("a", 6), ...ring("b", 5), ["a0", "x"], ["x", "b0"], ["a3", "b3", true]]), "bridge"), "a suggested link is not a recorded one");
  assert.equal(point(net([["hub", "a"], ["hub", "b"], ["hub", "c"], ["hub", "d"]]), "bridge"), undefined, "a star has no groups");
});
test("the busiest month counts rows once and says what has no month", () => {
  const links = (dates: string[]) => map("From,To,Relationship,Date\n" + dates.map((d, i) => "Group " + i + ",Group " + (i + 1) + ",helped," + d).join("\n") + "\n");
  assert.deepEqual([point(links(["2024-04-01", "2024-04-02", "2024-04-09", "2024-04-10", "2024-05-01", "2024-06-01", "2024"]), "time")].map(p => [p!.heading, p!.detail]),
    [["April 2024 was the busiest month", "4 of 6 dated entries. Next were several months, with 1 each. 1 more has only a year."]]);
  assert.equal(point(links(["2024-04-01", "2024-04-02", "2024-05-01", "2024-05-02"]), "time"), undefined, "level months");
  const paid = map("Date,Supplier,Amount,Project\n" + ["01/04/2024", "02/04/2024", "13/04/2024", "01/05/2024"].map((d, i) => d + ",Supplier " + i + "," + (i + 1) + ",Kitchen").join("\n"));
  assert.equal(point(paid, "time")!.detail, "3 of 4 dated payments. Next was May 2024, with 1.");
});
test("the most connected is named only when few share it", () => {
  assert.equal(point(net([["h", "a"], ["h", "b"], ["h", "c"], ["a", "b"]]), "connections")!.heading, "H has the most connections");
  assert.equal(point(net(ring("a", 6)), "connections"), undefined);
});
test("the rows behind a total add up to it, and what was left out is listed", () => {
  const g = map("Date,Supplier,Amount\n01/04/2024,Acorn Print,£100\n02/04/2024,Acorn Print,£20.50\n02/04/2024,Acorn Print,£20.50\n03/04/2024,Fern Foods,£30\n04/04/2024,Tide House,tbc\n05/04/2024,Quay Works,€9\n", "Date,Supplier,Net\n01/06/2024,Fern Foods,999\n");
  const p = point(g, "spending")!, nodes = new Map(g.nodes.map(n => [n.id, n]));
  assert.deepEqual(p.rows.map(r => [r.value, nodes.get(r.nodeId!)!.receipts!.map(x => x.recordNumber)]), [["£100", [2]], ["£20.50", [3, 4]]]);
  assert.equal(p.total, "£120.50");
  assert.ok(p.detail.startsWith("£120.50 of £150.50 (80%) across 2 payments"));
  assert.deepEqual(p.left.map(l => [l.why, l.rows.map(r => r.value)]), [["No amount Mossy could read", ["tbc"]], ["A different or unclear currency", ["€9"]], ["From files without a “Amount” column", [undefined]]]);
});
test("every point's rows are recorded, unrepeated and as many as it says", () => {
  const maps = [map("Funder,Recipient,Amount,Award Date\nBright Fund,Mill Shed,£10,2024-04-25\nMoor Fund,Mill Shed,£50,2024-05-25\nMoor Fund,Tide House,£20,2024-05-26\nMoor Fund,Canal Yard,,2024-05-27\n"),
    net([...ring("a", 6), ...ring("b", 5), ["a0", "x"], ["x", "b0"], ["x", "a3", true]]),
    map("From,To,Relationship,Date\nA,B,helped,2024-04-01\nB,C,helped,2024-04-02\nC,D,helped,2024-04-03\nD,E,helped,2024-05-01\nE,F,helped,2024-06-01\nF,G,helped,2024\n")];
  const seen = new Set<string>();
  for (const g of maps) for (const p of standsOut(g)) {
    seen.add(p.id);
    const edges = new Map(g.edges.map(e => [e.id, e])), keys = p.rows.map(r => r.nodeId ?? r.edgeIds[0]);
    assert.ok(p.rows.length > 0 && new Set(keys).size === keys.length, p.id);
    for (const r of [...p.rows, ...p.left.flatMap(l => l.rows)]) for (const id of r.edgeIds) assert.ok(edges.get(id) && !edges.get(id)!.inferred, p.id);
    if (p.id === "time") { assert.ok(p.detail.startsWith(p.rows.length + " of ")); }
    if (p.id === "funding") assert.deepEqual([p.rows.map(r => r.value), p.total, p.left[0].rows.length], [["£50", "£20"], "£70", 1]);
  }
  for (const id of ["bridge", "funding", "time"]) assert.ok(seen.has(id), id);
});
const on = (today: string, ...files: string[]) => standsOut(map(...files), undefined, new Date(today)).find(x => x.id === "change");
/** One dated event for each month listed, such as "2023-04". */
const events = (...months: string[]) => "Event,Date\n" + months.map((m, i) => "Event " + m + " " + i + "," + m + "-10").join("\n") + "\n";
const every = (from: number, to: number, times = 1) => Array.from({ length: to - from + 1 }, (_, i) => from + i).flatMap(m => Array<string>(times).fill(Math.floor(m / 12) + "-" + String(m % 12 + 1).padStart(2, "0")));
const at = (y: number, m: number) => y * 12 + m - 1;
test("a year is compared with the one before when a file covers both", () => {
  const p = on("2026-06-01", events(...every(at(2022, 12), at(2023, 12)), ...every(at(2024, 1), at(2025, 1), 2)))!;
  assert.deepEqual([p.heading, p.detail], ["More dated entries in 2024 than in 2023", "24, up from 12. Only years your files cover from start to end are compared."]);
  assert.equal(p.rows.length, 36);
  assert.deepEqual(p.left.map(l => [l.why, l.rows.length]), [["Dated outside these two years", 3]]);
});
test("a part-finished year, or a year still to end, is never a change", () => {
  const months = [...every(at(2022, 12), at(2023, 12), 2), ...every(at(2024, 1), at(2024, 6))];
  assert.equal(on("2026-06-01", events(...months)), undefined, "the file stops in June");
  assert.equal(on("2026-06-01", events(...months, "2034-06")), undefined, "a slip ten years out doesn't stretch it");
  assert.equal(on("2024-09-01", events(...every(at(2022, 12), at(2023, 12), 2), ...every(at(2024, 1), at(2025, 1)))), undefined, "planned dates don't finish the year");
  assert.equal(on("2026-06-01", events(...every(at(2022, 12), at(2025, 1)))), undefined, "level years");
});
test("a file that only starts in the later year is left out and listed", () => {
  const long = events(...every(at(2022, 12), at(2023, 12)), ...every(at(2024, 1), at(2025, 1)));
  assert.equal(on("2026-06-01", long, events(...every(at(2024, 1), at(2024, 12), 3)).replaceAll("Event 2", "Visit 2")), undefined);
  const p = on("2026-06-01", events(...every(at(2022, 12), at(2023, 12), 2), ...every(at(2024, 1), at(2025, 1))), events(...every(at(2024, 1), at(2024, 12), 3)).replaceAll("Event 2", "Visit 2"))!;
  assert.match(p.detail, /^12, down from 24\./);
  assert.deepEqual(p.left.map(l => [l.why, l.rows.length]), [["From files that don't cover both years", 36], ["Dated outside these two years", 3]]);
});
test("spending by month joins up, in years from April, unless a month is missing", () => {
  const file = (m: string, n: number) => "Date,Supplier,Amount\n" + Array.from({ length: n }, (_, i) => m + "-0" + (i + 1) + "," + (m < "2024-04" ? ["Acorn Print", "Fern Foods"] : ["Acorn Print", "Tide House", "Quay Works"])[i] + ",£10").join("\n") + "\n";
  const files = every(at(2023, 4), at(2025, 3)).map(m => file(m, m < "2024-04" ? 2 : 3));
  const p = on("2026-06-01", ...files)!;
  assert.equal(p.heading, "More payments in 2024/25 than in 2023/24");
  assert.equal(p.detail, "36, up from 24. 2 supplier names appear only in 2024/25, and 1 only in 2023/24. Years here run from April to March. Only years your files cover from start to end are compared.");
  assert.equal(on("2026-06-01", ...files.filter((_, i) => i !== 5)), undefined);
});
