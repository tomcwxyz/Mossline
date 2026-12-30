import AxeBuilder from "@axe-core/playwright";
import {test,expect,type Page} from "@playwright/test";

const source=[
  "Name,Type,Latitude,Longitude",
  "Harbour Workshop,Organisation,54.9783,-1.6178",
  "Community Kitchen,Organisation,54.5253,-1.559",
  "Shared Garden,Project,54.5742,-1.235"
].join("\n")+"\n";

async function previewMap(page:Page){
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-drop input[type=file]").setInputFiles({
    name:"local-projects.csv",mimeType:"text/csv",buffer:Buffer.from(source)
  });
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
  await page.getByRole("button",{name:"Preview my map"}).click();
  await expect(page.getByRole("region",{name:"Unsaved map preview"})).toBeVisible();
}

const storedMapAndEdits=()=>Object.fromEntries(
  Array.from({length:window.localStorage.length},(_,i)=>window.localStorage.key(i))
    .filter((key):key is string=>!!key&&/mossline:edits:v1:|mossline:map-library|mossline:atlas-annotations|mossline-maps/i.test(key))
    .sort().map(key=>[key,window.localStorage.getItem(key)])
);

test("a person can edit an imported map before keeping it, without persisting a preview",async({page})=>{
  await page.goto("/");
  const before=await page.evaluate(storedMapAndEdits);
  await previewMap(page);
  await page.locator(".ml-data-toggle").click();
  const table=page.getByRole("region",{name:"Records table"});
  const row=table.locator("tbody tr").filter({hasText:"Harbour Workshop"}).first();
  await row.getByRole("button",{name:"Edit name of Harbour Workshop"}).click();
  const cell=table.getByRole("textbox",{name:"name of Harbour Workshop"});
  await cell.fill("Harbour Skills Workshop");
  await cell.press("Enter");
  await expect(table).toContainText("Harbour Skills Workshop");
  const after=await page.evaluate(storedMapAndEdits);
  expect(after).toEqual(before);

  page.once("dialog",dialog=>dialog.accept());
  await page.getByRole("button",{name:"Discard preview"}).click();
  await expect(page.getByRole("region",{name:"Unsaved map preview"})).toHaveCount(0);
  await expect(page.getByRole("heading",{name:"See the relationships, not just the parts."})).toBeVisible();
  expect(await page.evaluate(storedMapAndEdits)).toEqual(before);
});

test("keeping a preview preserves original source and reversible changes on reopening",async({page})=>{
  await previewMap(page);
  await page.locator(".ml-data-toggle").click();
  const table=page.getByRole("region",{name:"Records table"});
  await table.getByRole("button",{name:"Edit name of Harbour Workshop"}).click();
  await table.getByRole("textbox",{name:"name of Harbour Workshop"}).fill("Harbour Skills Workshop");
  await table.getByRole("textbox",{name:"name of Harbour Workshop"}).press("Enter");
  await expect(table).toContainText("Harbour Skills Workshop");
  // Invalid theme edits must not poison the entire saved edit layer.
  await table.getByRole("button",{name:"Edit themes of Harbour Skills Workshop"}).click();
  const themes=table.getByRole("textbox",{name:"themes of Harbour Skills Workshop"});
  await themes.fill("x".repeat(81));
  await themes.press("Enter");
  await expect(page.getByRole("alert").filter({hasText:"each no longer than 80 characters"})).toBeVisible();
  await expect(table).not.toContainText("x".repeat(81));
  await page.getByRole("button",{name:"Keep this map"}).click();
  await expect(page.getByRole("region",{name:"Unsaved map preview"})).toHaveCount(0);
  await expect(page.locator(".ml-toast")).toContainText("Kept");
  // A kept map starts in normal browsing mode; its Data drawer is opened on demand.
  await page.locator(".ml-data-toggle").click();
  await expect(page.locator(".ml-data-table")).toContainText("Harbour Skills Workshop");
  await page.reload();
  await page.getByRole("button",{name:/local projects/i}).click();
  await expect(page.getByRole("heading",{name:"What Mossy found"})).toBeVisible();
  await page.locator(".ml-data-toggle").click();
  await expect(page.getByRole("region",{name:"Records table"})).toContainText("Harbour Skills Workshop");
  // The original CSV remains available: undo works even after a full reload.
  await page.getByRole("button",{name:"Undo last change"}).click();
  await expect(page.getByRole("region",{name:"Records table"})).toContainText("Harbour Workshop");
  const original=page.getByRole("region",{name:"Records table"}).locator("tbody tr")
    .filter({hasText:"Harbour Workshop"}).first();
  await expect(original.locator(".ml-data-source")).toHaveText("local-projects.csv");
});

test("a ledger keeps every payment, and says when a name repeats",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-drop input[type=file]").setInputFiles({name:"ledger.csv",mimeType:"text/csv",buffer:Buffer.from(
    "Name,Paid on,Amount\nAcorn Print,01/04/2024,120\nAcorn Print,02/05/2024,300\nFresh Foods,02/05/2024,96\nFresh Foods,02/05/2024,96\n,03/05/2024,15\n")});
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
  await expect(page.getByText("“Acorn Print” names 2 rows with different details")).toBeVisible();
  await expect(page.getByText("1 row is an exact repeat")).toBeVisible();
  await expect(page.getByText("1 source row was not included.")).toBeVisible();
  await page.locator("summary").filter({hasText:"How Mossy understood your files"}).click();
  await expect(page.getByText("No name in the “Name” column · 1")).toBeVisible();
  await page.getByRole("button",{name:"Preview my map"}).click();
  await page.locator(".ml-data-toggle").click();
  await expect(page.getByRole("region",{name:"Records table"}).locator("tbody tr").filter({hasText:"Acorn Print"})).toHaveCount(2);
});

test("a report with a title, totals and lists of partners is read, and each choice can be changed",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-drop input[type=file]").setInputFiles({name:"partners-report.csv",mimeType:"text/csv",buffer:Buffer.from([
    "Partnership report 2025,,,","Prepared by the team,,,","Organisation,Town,Staff,Partner organisations",
    'Mill Shed,Leeds,4,"Tide House; New Loom"',"Tide House,Hull,9,","TOTAL,,13,"].join("\n"))});
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
  const totals=page.locator(".ml-add-totals");
  await expect(totals).toContainText("3records found");
  await expect(totals).toContainText("2recorded connections");
  await page.getByText("How Mossy understood your files",{exact:true}).click();
  await expect(page.locator(".ml-add-ledger")).toContainText("Headings read from row 3");
  await expect(page.locator(".ml-add-ledger")).toContainText("A total, not a record · 1");

  await page.getByRole("button",{name:"Change how Mossy understood my files"}).click();
  const adjust=page.getByRole("button",{name:/Adjust how Mossy reads your files/});
  if(await adjust.isVisible())await adjust.click();
  const connect=page.getByRole("checkbox",{name:"Connect to the names in “Partner organisations”"});
  await expect(connect).toBeChecked();
  const issues=await new AxeBuilder({page}).include(".ml-atlas").withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();
  expect(issues.violations.map(v=>v.id)).toEqual([]);
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({width:1280,height:900});
  await connect.uncheck();
  await page.getByRole("button",{name:"Check what this adds"}).click();
  await expect(totals).toContainText("2records found");
  await expect(totals).not.toContainText("connections");

  await page.getByRole("button",{name:"Change how Mossy understood my files"}).click();
  const headings=page.getByLabel("Headings are on");
  await expect(headings).toHaveValue("3");
  await headings.selectOption("1");
  await expect(page.getByLabel("Name column")).toHaveValue("Partnership report 2025");
  await headings.selectOption("3");
  await expect(page.getByLabel("Name column")).toHaveValue("Organisation");
});

async function review(page:Page,name:string,buffer:Buffer,checkFirst=false){
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-drop input[type=file]").setInputFiles({name,mimeType:"text/csv",buffer});
  // A less certain reading is shown for checking before the result.
  if(checkFirst)await page.getByRole("button",{name:"Check what this adds"}).click();
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
}

test("an attendance grid becomes links, and accents in older files survive",async({page})=>{
  await review(page,"attendance.csv",Buffer.from("Name,Launch Jan,Workshop Feb\nZo\u00eb Caf\u00e9,x,x\nJo Pell,,x\n","latin1"));
  await expect(page.locator(".ml-add-totals")).toContainText("4records found");
  await expect(page.locator(".ml-add-totals")).toContainText("3recorded connections");
  await page.getByText("How Mossy understood your files",{exact:true}).click();
  await expect(page.locator(".ml-add-ledger")).toContainText("older Windows text");
  await page.getByRole("button",{name:"Change how Mossy understood my files"}).click();
  await page.getByRole("checkbox",{name:/Connect to the 2 ticked columns: Launch Jan, Workshop Feb/}).uncheck();
  await page.getByRole("button",{name:"Check what this adds"}).click();
  await expect(page.locator(".ml-add-totals")).toContainText("2records found");
  await page.getByRole("button",{name:"Preview my map"}).click();
  await page.locator(".ml-data-toggle").click();
  await expect(page.getByRole("region",{name:"Records table"})).toContainText("Zo\u00eb Caf\u00e9");
});

test("yearly figures are drawn in the record panel, with gaps left as gaps",async({page})=>{
  await review(page,"wards.csv",Buffer.from("Ward,Indicator,2019,2020,2021,2022\nDalston,Low income (%),31.2,33.0,..,30.8\nHarringay,Low income (%),25.0,26.1,25.2,24.4\n"),true);
  await page.getByRole("button",{name:"Preview my map"}).click();
  await expect(page.getByRole("region",{name:"Unsaved map preview"})).toBeVisible();
  await page.getByRole("button",{name:/Explore this record/}).click();
  await expect(page.locator(".ml-inspector h2")).toHaveText("Low income (%)");
  const figures=page.getByRole("region",{name:"Figures by year"});
  await expect(figures.getByRole("listitem")).toHaveCount(2);
  await expect(figures).toContainText("Harringay");
  await expect(figures).toContainText("31.2 in 2019 · 30.8 in 2022 · no figure for 2021");
  await expect(figures.getByRole("img",{name:"Dalston: 2019 31.2, 2020 33.0, 2021 no figure, 2022 30.8"})).toBeVisible();
  const issues=await new AxeBuilder({page}).include("section[aria-label='Figures by year']").withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();
  expect(issues.violations.map(v=>v.id)).toEqual([]);
  // Finding one area hides the other's links, not its own figures.
  await page.keyboard.press("/");
  await page.keyboard.type("Low income");
  await expect(figures.getByRole("listitem")).toHaveCount(2);
});

test("look-alike names are asked about, combined, undone and remembered",async({page})=>{
  await review(page,"partners.csv",Buffer.from("Organisation,Town\nMill Shed,Leeds\nMill Shed Ltd,Leeds\nMill Shed Trust,York\nAllendale Larder,Hexham\nAlendale Larder,Hexham\nTide House,Hull\n"));
  await page.getByRole("button",{name:"Preview my map"}).click();
  await expect(page.getByRole("region",{name:"Unsaved map preview"})).toBeVisible();
  const panel=page.locator(".ml-inspector");
  await expect(panel).toContainText("2 sets of names may be the same thing");
  await panel.getByRole("button",{name:/Check them/}).click();
  await expect(panel.getByRole("heading",{name:"Are these the same?"})).toBeFocused();
  const scan=()=>new AxeBuilder({page}).include(".ml-inspector").withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();
  expect((await scan()).violations.map(v=>v.id)).toEqual([]);

  const mill=panel.getByRole("group",{name:/Mill Shed/});
  await expect(mill.getByRole("checkbox")).toHaveCount(3);
  await expect(mill).toContainText("Same name apart from “Trust”");
  await expect(mill).toContainText("Town: York");
  // Two of the three are the same; the third is answered as different at the same time.
  await mill.getByRole("checkbox",{name:/Mill Shed Trust/}).uncheck();
  await mill.getByLabel("Keep the name").selectOption("Mill Shed Ltd");
  await mill.getByRole("button",{name:"Combine the 2 ticked"}).click();
  await expect(panel.getByRole("status")).toContainText("Combined 2 records as “Mill Shed Ltd”");
  await expect(mill).toHaveCount(0);
  await expect(panel).toContainText("1 to check");
  await panel.getByRole("button",{name:"Undo"}).click();
  await expect(mill.getByRole("checkbox")).toHaveCount(3);
  await mill.getByRole("checkbox",{name:/Mill Shed Trust/}).uncheck();
  await mill.getByRole("button",{name:"Combine the 2 ticked"}).click();
  await panel.getByRole("group",{name:/Allendale/}).getByRole("button",{name:"Different, keep apart"}).click();
  await expect(panel).toContainText("Nothing left to check");
  expect((await scan()).violations.map(v=>v.id)).toEqual([]);

  // Kept with the map, and still answered after reopening it.
  await page.getByRole("button",{name:"Keep this map"}).click();
  await expect(page.getByRole("region",{name:"Unsaved map preview"})).toHaveCount(0);
  await page.locator(".ml-data-toggle").click();
  await expect(page.getByRole("region",{name:"Records table"}).locator("tbody tr")).toHaveCount(5);
  await page.getByRole("button",{name:"Close data table"}).click();
  await page.getByRole("button",{name:/^Edit · 3/}).click();
  await page.getByRole("group",{name:"Editing"}).getByRole("button",{name:/Changes/}).click();
  await expect(page.locator(".ml-edit-changes")).toContainText("Combined “Mill Shed");
  await expect(page.locator(".ml-edit-changes")).toContainText("Kept apart “A");
  await expect(panel).not.toContainText("may be the same thing");
});

test("records combined while adding data can be undone, and answers aren't asked again",async({page})=>{
  await review(page,"partners.csv",Buffer.from("Organisation,Town\nMill Shed,Leeds\nThe Mill Shed Ltd,Leeds\nTide House,Hull\n"));
  const same=page.locator(".ml-add-same li");
  await expect(same).toHaveCount(1);
  await expect(same).toContainText("Mill Shed and The Mill Shed Ltd");
  await same.getByRole("checkbox").check();
  await expect(same).toContainText("Will be combined");
  await page.getByRole("button",{name:"Preview my map"}).click();
  await expect(page.locator(".ml-data-toggle")).toContainText("2");
  await page.getByRole("button",{name:"Keep this map"}).click();
  await expect(page.getByRole("region",{name:"Unsaved map preview"})).toHaveCount(0);
  await expect(page.locator(".ml-data-toggle")).toContainText("2");

  // More data for the same map: the answered pair isn't listed, a new one is, and it is combined as a change too.
  const add=async(rows:string)=>{
    await page.locator(".ml-dataset summary").click();
    await page.getByRole("button",{name:/^Add data/}).click();
    await page.locator(".ml-add-drop input[type=file]").setInputFiles({name:"partners.csv",mimeType:"text/csv",buffer:Buffer.from("Organisation,Town\n"+rows)});
    await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
  };
  await add("Mill Shed,Leeds\nThe Mill Shed Ltd,Leeds\nTide House,Hull\nTide House Ltd,Hull\n");
  await expect(same).toHaveCount(1);
  await expect(same).toContainText("Tide House");
  await same.getByRole("checkbox").check();
  await page.getByRole("button",{name:"Add and explore"}).click();
  await expect(page.locator(".ml-toast")).toContainText("1 pair combined");
  await expect(page.locator(".ml-data-toggle")).toContainText("2");

  await page.getByRole("button",{name:/^Edit · 2/}).click();
  await page.getByRole("group",{name:"Editing"}).getByRole("button",{name:/Changes/}).click();
  const changes=page.locator(".ml-edit-changes");
  await expect(changes).toContainText("Combined “Tide House” and “Tide House Ltd”");
  await expect(changes).toContainText("Ticked as the same when the data was added");
  await changes.getByRole("button",{name:/^Undo/}).first().click();
  await expect(page.locator(".ml-data-toggle")).toContainText("3");
});

test("a story follows a combined record, and goes back when that is undone",async({page})=>{
  await review(page,"partners.csv",Buffer.from("Organisation,Town\nMill Shed,Leeds\nMill Shed Trust,Leeds\nTide House,Hull\n"));
  await page.getByRole("button",{name:"Preview my map"}).click();
  await page.getByRole("button",{name:"Keep this map"}).click();
  await expect(page.getByRole("region",{name:"Unsaved map preview"})).toHaveCount(0);
  await page.locator(".ml-toast button").click();
  const panel=page.locator(".ml-inspector"),editor=page.getByRole("complementary",{name:"Writing a story"});
  const stories=async()=>{await page.locator(".ml-dataset summary").click();await page.getByRole("button",{name:/^Stories/}).click();};
  await page.locator(".ml-data-toggle").click();
  await page.locator(".ml-data-table tbody tr").filter({hasText:"Mill Shed Trust"}).locator(".ml-data-locate").click();
  await page.getByRole("button",{name:"Close data table"}).click();
  await stories();
  await editor.getByLabel("New story").fill("The shed");
  await editor.getByRole("button",{name:"Start a story"}).click();
  await editor.getByRole("button",{name:"Add a step from this view"}).click();
  await editor.getByLabel("Heading").fill("Where it began");
  await expect(editor.locator(".ml-story-view")).toContainText("Mill Shed Trust");
  await editor.getByRole("button",{name:"Close stories"}).click();
  await page.getByRole("button",{name:"Clear selection"}).click();

  await panel.getByRole("button",{name:/Check them/}).click();
  await panel.getByLabel("Keep the name").selectOption("Mill Shed");
  await panel.getByRole("button",{name:"Same, combine them"}).click();
  // It reopens on the step being written.
  await stories();
  await expect(editor.locator(".ml-story-view")).toContainText("Mill Shed selected");
  await expect(panel.locator("h2")).toHaveText("Mill Shed");
  await expect(editor).not.toContainText("in the map any more");
  // Writing more doesn't change which record the author chose.
  await editor.getByLabel("Heading").fill("Where it all began");
  await editor.getByRole("button",{name:"Close stories"}).click();
  await page.getByRole("button",{name:"Clear selection"}).click();
  await page.getByRole("button",{name:/^Edit · 1/}).click();
  await page.getByRole("group",{name:"Editing"}).getByRole("button",{name:/Changes/}).click();
  await page.locator(".ml-edit-changes").getByRole("button",{name:/^Undo/}).click();
  // It reopens on the step being written.
  await stories();
  await expect(editor.locator(".ml-story-view")).toContainText("Mill Shed Trust selected");
  await expect(editor.getByLabel("Heading")).toHaveValue("Where it all began");
});
