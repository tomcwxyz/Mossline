import test from "node:test";
import assert from "node:assert/strict";
import { strToU8, zipSync } from "fflate";
import { applySources, readDelimited, readXlsx, recogniseTable } from "../src/index";

/** Every name and number here is invented. */
const read = (csv: string) => readDelimited("money.csv", csv);
const suggested = (csv: string) => recogniseTable(read(csv))[0].shape;

test("spending needs a supplier, a date and an amount on the rows", () => {
  assert.equal(suggested("Date,Payee,Paid\n1 April 2024,Acorn Print,£10\n2 April 2024,Mill Shed,£20\n").name, "Spending");
  for (const csv of [
    "Supplier,Contact,Phone\nAcorn Print,Amara,01632 960001\n",
    "Supplier,Date joined,Payment terms\nAcorn Print,01/04/2024,30 days net\n",
    "Contract title,Supplier,Start date,Value\nUpkeep,Acorn Print,01/04/2024,£10\n",
    "Name,Supplier,Date,Amount\nLeaflets,Acorn Print,01/04/2024,£10\n"
  ]) assert.notEqual(suggested(csv).name, "Spending", csv);
});
test("a payment missing its date or supplier keeps a readable name", () => {
  const table = read("Date,Supplier,Paid\n01/04/2024,Acorn Print,10\n,Mill Shed,20\n03/04/2024,,30\n04/04/2024,Acorn Print,40\n");
  const { graph } = applySources([{ table, shape: recogniseTable(table)[0].shape, use: "records" }], null);
  assert.deepEqual(graph.nodes.filter(n => n.properties?.Paid).map(n => n.label),
    ["Acorn Print · 01/04/2024", "Mill Shed · undated", "03/04/2024", "Acorn Print · 04/04/2024"]);
  assert.equal(graph.edges.length, 3);
});
test("the date paid is chosen over the invoice date", () => {
  const shape = suggested("Invoice date,Date paid,Supplier,Amount\n01/03/2024,01/04/2024,Acorn Print,10\n");
  assert.match(shape.records[0].label, /Date paid/);
});
test("Excel dates are read as dates, and other numbers are left alone", () => {
  const book = (props: string) => readXlsx("dates.xlsx", zipSync({
    "xl/workbook.xml": strToU8("<workbook>" + props + '<sheets><sheet name="A" r:id="r1"/></sheets></workbook>'),
    "xl/_rels/workbook.xml.rels": strToU8('<Relationships><Relationship Id="r1" Target="worksheets/sheet1.xml"/></Relationships>'),
    "xl/styles.xml": strToU8('<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd\\ mmmm\\ yyyy"/><numFmt numFmtId="165" formatCode="0.0&quot; days&quot;"/></numFmts>' +
      '<cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/><xf numFmtId="22"/></cellXfs></styleSheet>'),
    "xl/worksheets/sheet1.xml": strToU8('<worksheet><row r="1">' + "ABCDE".split("").map(c => `<c r="${c}1" t="str"><v>${c}</v></c>`).join("") + '</row><row r="2">' +
      "ABCDE".split("").map((c, i) => `<c r="${c}2" s="${i}"><v>45383${i === 4 ? ".5" : ""}</v></c>`).join("") + "</row></worksheet>")
  }))[0].rows[0];
  assert.deepEqual(book(""), ["45383", "2024-04-01", "2024-04-01", "45383", "2024-04-01 12:00"]);
  assert.equal(book('<workbookPr date1904="1"/>')[1], "2028-04-02");
});
