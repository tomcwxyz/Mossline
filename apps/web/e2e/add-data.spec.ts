import {test,expect,type Page} from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import {readFileSync} from "node:fs";
import {resolve} from "node:path";

// Invented files in the real layouts of 360Giving, the Charity Commission
// register, Companies House and Kumu (data/generators/source-samples.mjs).
const SAMPLES=resolve(__dirname,"../public/samples")+"/";
const file=(name:string,mimeType="text/plain")=>({name,mimeType,buffer:readFileSync(SAMPLES+name)});
const axe=(page:Page)=>new AxeBuilder({page}).include(".ml-add").withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();

test("one way in: grants, register and Kumu files join on identifiers into a new map",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await expect(page.getByRole("heading",{name:"Bring in your data"})).toBeVisible();
  expect((await axe(page)).violations).toEqual([]);
  await page.locator(".ml-add-drop input[type=file]").setInputFiles([
    file("360giving-grants.csv","text/csv"),file("publicextract.charity.txt"),
    file("publicextract.charity_classification.txt"),file("companies-house.csv","text/csv"),
    file("kumu-map.xlsx","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")]);
  // Recognised files go straight to a reversible review.
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
  await page.getByRole("button",{name:"Change how Mossy understood my files"}).click();
  await expect(page.getByRole("heading",{name:"Here's how Mossy read your data"})).toBeVisible();
  await page.getByRole("button",{name:/Adjust how Mossy reads your files/}).click();
  const card=(name:string)=>page.locator(".ml-add-table").filter({has:page.getByText(name,{exact:true})});
  await expect(card("360giving-grants.csv").getByRole("combobox",{name:"Read as"})).toHaveValue("0");
  await expect(card("360giving-grants.csv").locator("select option:checked")).toHaveText("360Giving grants");
  await expect(card("companies-house.csv").getByRole("radio",{name:/Fill in/})).toBeChecked();
  await expect(card("kumu-map.xlsx · Connections").locator("select option:checked")).toHaveText("Kumu connections");
  expect((await axe(page)).violations).toEqual([]);
  await page.getByLabel("Map name").fill("Upper dale (test)");
  await page.getByRole("button",{name:/Check what this adds/}).click();
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
  await page.getByText("How Mossy understood your files",{exact:true}).click();
  await expect(page.locator(".ml-add-joins")).toContainText("360giving-grants.csv ↔ companies-house.csv");
  await expect(page.locator(".ml-add-ledger")).toContainText("Grants to individuals are left out · 1");
  // Same name without a shared identifier is listed, unticked.
  const pair=page.locator(".ml-add-same li").filter({hasText:"Hexmoor Youth Project"});
  await expect(pair.getByRole("checkbox")).not.toBeChecked();
  await page.locator(".ml-add-interpretation--places > summary").click();
  await expect(page.locator(".ml-add-places")).toContainText("approximately");
  expect((await axe(page)).violations).toEqual([]);
  await page.getByRole("button",{name:"Preview my map"}).click();
  await expect(page.getByRole("region",{name:"Unsaved map preview"})).toBeVisible();
  await page.getByRole("button",{name:"Keep this map"}).click();

  const atlas=page.locator(".ml-atlas:not(.ml-home):not(.ml-add)");
  await expect(atlas).toBeVisible();
  await expect(page.locator(".ml-dataset summary strong")).toHaveText("Upper dale (test)");
  await expect(page.locator(".ml-toast")).toContainText("Kept ‘Upper dale (test)’");
  await page.locator(".ml-search input").fill("Allendale Larder");
  await page.locator(".ml-data-toggle").click();
  await page.locator(".ml-data-table tbody .ml-data-locate").first().click();
  const panel=page.locator(".ml-inspector");
  await expect(panel.locator("h2")).toHaveText("Allendale Larder");
  await expect(panel.locator(".ml-identifiers")).toContainText("Charity 1990001 (England and Wales)");
  await expect(panel.locator(".ml-identifiers")).toContainText("Company 99000001");
  await expect(panel.locator(".ml-receipt-list")).toContainText("companies-house.csv · #2");
  await expect(panel.locator(".ml-approx-note")).toContainText("postcode sector NE47 9");
  await expect(panel.locator(".ml-tags")).toContainText("The prevention or relief of poverty");
});

test("adding to the open map fills in records it already has",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-drop input[type=file]").setInputFiles([file("360giving-grants.csv","text/csv")]);
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
  await page.getByLabel("Map name").fill("Grants only (test)");
  await page.getByRole("button",{name:"Preview my map"}).click();
  await expect(page.getByRole("region",{name:"Unsaved map preview"})).toBeVisible();
  await page.getByRole("button",{name:"Keep this map"}).click();
  await expect(page.locator(".ml-dataset summary small")).toContainText("9 records");

  await page.locator(".ml-dataset summary").click();
  await page.getByRole("button",{name:"Add data…"}).click();
  await expect(page.locator(".ml-add-title")).toHaveText("Add data to Grants only (test)");
  await page.locator(".ml-add-drop input[type=file]").setInputFiles([file("companies-house.csv","text/csv")]);
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
  await page.getByRole("button",{name:"Change how Mossy understood my files"}).click();
  await expect(page.getByRole("radio",{name:/Add to Grants only \(test\)/})).toBeChecked();
  await page.getByRole("button",{name:/Adjust how Mossy reads your files/}).click();
  await expect(page.getByRole("radio",{name:/Fill in/})).toBeChecked();
  await page.getByRole("button",{name:/Check what this adds/}).click();
  await expect(page.locator(".ml-add-totals")).toContainText("2existing records updated");
  await expect(page.locator(".ml-add-totals")).not.toContainText("records found");
  await page.getByText("How Mossy understood your files",{exact:true}).click();
  await expect(page.locator(".ml-add-ledger")).toContainText("Not about a record you already have · 1");
  await page.getByRole("button",{name:"Add and explore"}).click();
  await expect(page.locator(".ml-dataset summary small")).toContainText("9 records");
  await expect(page.locator(".ml-toast")).toContainText("2 filled in");
});

test("a large grants file stays readable: grants as links, groupings, ranked funders and monthly rows",async({page},info)=>{
  test.setTimeout(150_000);
  const {execFileSync}=await import("node:child_process");
  const csv=info.outputPath("large-grants.csv");
  execFileSync(process.execPath,[resolve(__dirname,"../../../data/generators/large-grants.mjs"),csv]);
  await page.setViewportSize({width:390,height:844});
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-drop input[type=file]").setInputFiles(csv);
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible({timeout:90_000});
  await page.getByRole("button",{name:"Preview my map"}).click();
  await expect(page.getByRole("region",{name:"Unsaved map preview"})).toBeVisible();
  await page.getByRole("button",{name:"Keep this map"}).click();
  // Mossy now recognises a grant portfolio and recommends the Funding lens.
  await expect(page.getByRole("navigation",{name:"Atlas lenses"}).getByRole("button",{name:"Funding"}))
    .toHaveAttribute("aria-current","page");
  // The full-network controls are still available whenever users choose Network.
  await page.getByRole("navigation",{name:"Atlas lenses"}).getByRole("button",{name:"Network"}).click();
  await page.getByRole("button",{name:/Refine results/}).click({timeout:60_000});
  await expect(page.getByRole("combobox",{name:"Grants"})).toHaveValue("links");
  await page.getByRole("button",{name:"Hide filters"}).click();
  const lens=(name:string)=>page.getByRole("navigation",{name:"Atlas lenses"}).getByRole("button",{name:new RegExp("^"+name)}).click();
  await lens("Themes");
  await page.getByRole("button",{name:/Show groups/}).click();
  const groupBy=page.locator(".ml-group-by select");
  await expect(groupBy).toHaveValue("programme");
  await groupBy.selectOption("topics");
  await expect(page.locator(".ml-tag-card")).toContainText("Not in your source");
  await lens("Funding");
  await expect(page.locator(".ml-sankey")).toBeVisible();
  await page.getByRole("group",{name:"Funding view"}).getByRole("button",{name:"Ranked bars"}).click();
  await expect(page.locator(".ml-funding-bars")).toContainText("Largest funders");
  await expect(page.locator(".ml-funding-bars")).toContainText("other funders");
  await lens("Timeline");
  await expect(page.locator(".ml-lane-label").first()).toContainText("Recorded per month");
  const busiest=page.locator(".ml-lane").filter({hasText:"Northfield Community Foundation"});
  await expect(busiest).toContainText("2,007 grants");
});

test("a suggested spreadsheet gets a review and can be reinterpreted",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-drop input[type=file]").setInputFiles({
    name:"community-ideas.csv",mimeType:"text/csv",
    buffer:Buffer.from("Name,Organisation,Theme,Postcode\nFood club,Neighbourhood Trust,Food,NE1 1AA\nCycle repairs,Neighbourhood Trust,Transport,NE2 2AA\n")
  });
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
  await expect(page.getByText(/suggested how to read some of these files/i)).toBeVisible();
  await expect(page.locator(".ml-add-totals")).toContainText("records found");
  await page.getByLabel("Map name").fill("Community ideas");
  await page.getByRole("button",{name:"Change how Mossy understood my files"}).click();
  await expect(page.getByRole("heading",{name:"Here's how Mossy read your data"})).toBeVisible();
  // Suggestions are editable, rather than silently treated as facts.
  await expect(page.getByRole("combobox",{name:"Read as"})).toBeVisible();
});

test("a standalone relationship CSV reveals real links between minimal, editable endpoints",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-drop input[type=file]").setInputFiles({
    name:"links.csv",mimeType:"text/csv",
    buffer:Buffer.from("From,To,Relationship\nAlice,Bob,helps\nBob,Charlie,works with\n")
  });
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
  await expect(page.locator(".ml-add-totals")).toContainText("3records found");
  await expect(page.locator(".ml-add-totals")).toContainText("2recorded connections");
  await expect(page.getByText(/Their identities and types have not been verified/)).toBeVisible();
  await page.getByRole("button",{name:"Preview my map"}).click();
  await expect(page.getByRole("region",{name:"Unsaved map preview"})).toBeVisible();
  await page.getByRole("button",{name:"Keep this map"}).click();
  await expect(page.locator(".ml-dataset summary small")).toContainText("3 records · 2 recorded links");
  await page.getByRole("button",{name:"Edit"}).click();
  await expect(page.getByRole("button",{name:"Done"})).toBeVisible();
});

test("copy-pasted tabular data joins the same throw → review → edit journey",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-knows").filter({hasText:"Or paste rows or JSON"}).locator("summary").click();
  await page.getByLabel("Paste a table copied from a spreadsheet, CSV or JSON").fill(
    "From\tTo\tRelationship\nAlice\tBob\thelps\nBob\tCharlie\tworks with"
  );
  await page.getByRole("button",{name:"Explore pasted data"}).click();
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
  await expect(page.locator(".ml-add-totals")).toContainText("3records found");
  await expect(page.locator(".ml-add-totals")).toContainText("2recorded connections");
  await page.getByRole("button",{name:"Preview my map"}).click();
  await expect(page.getByRole("region",{name:"Unsaved map preview"})).toBeVisible();
  await page.getByRole("button",{name:"Keep this map"}).click();
  await expect(page.locator(".ml-dataset summary small")).toContainText("3 records · 2 recorded links");
});

test("free-form pasted prose is not misrepresented as a verified network",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-knows").filter({hasText:"Or paste rows or JSON"}).locator("summary").click();
  await page.getByLabel("Paste a table copied from a spreadsheet, CSV or JSON").fill(
    "Alice helped Bob at the community centre."
  );
  await page.getByRole("button",{name:"Explore pasted data"}).click();
  await expect(page.locator(".ml-add-error")).toContainText("Paste a table with a heading row");
  await expect(page.getByRole("heading",{name:"Bring in your data"})).toBeVisible();
});

test("blank cells that mean the same as above are read that way, said so, and can be turned off",async({page},info)=>{
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-drop input[type=file]").setInputFiles({name:"who-runs-what.csv",mimeType:"text/csv",
    buffer:Buffer.from("Team,Project,Lead\nFood,Kitchen,Amara\n,Fridge,Jo\n,Cooking,Sam\nOutdoors,Parks,Lee\n,Bikes,Priya\n")});
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
  const told=page.getByRole("note").filter({hasText:"the same as the row above"});
  await expect(told).toContainText("“Team” in 3 rows");
  expect((await axe(page)).violations).toEqual([]);
  await page.getByRole("button",{name:"Change how Mossy understood my files"}).click();
  const team=page.getByRole("checkbox",{name:/Blank cells in “Team” mean the same/});
  await expect(team).toBeChecked();
  expect((await axe(page)).violations).toEqual([]);
  await team.focus();await page.keyboard.press("Space");
  await expect(team).not.toBeChecked();
  await page.getByRole("button",{name:/Check what this adds/}).click();
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
  await expect(told).toHaveCount(0);
  await expect(page.getByRole("note").filter({hasText:"Mossy left them blank"})).toContainText("“Team”");
  await page.getByRole("button",{name:"Change how Mossy understood my files"}).click();
  await team.check();
  await expect(team).toBeEnabled();
  await page.getByRole("button",{name:/Check what this adds/}).click();
  await page.getByRole("button",{name:"Preview my map"}).click();
  await page.getByRole("button",{name:"Keep this map"}).click();
  if(info.project.name.includes("mobile"))return;
  await page.locator(".ml-search input").fill("Fridge");
  await page.locator(".ml-data-toggle").click();
  await page.locator(".ml-data-table tbody .ml-data-locate").first().click();
  await expect(page.locator(".ml-inspector .ml-receipt-list")).toContainText("Left out in this row, so read as the same as the row above: “Team”");
});

test("blanks that could mean either thing stay blank, and the review says so",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-drop input[type=file]").setInputFiles({name:"groups.csv",mimeType:"text/csv",
    buffer:Buffer.from("Organisation,Town,Contact\nMill Shed,Leeds,Amara\n,Leeds,Jo\nTide House,Hull,Sam\nCanal Yard,Hull,Lee\nFern Studio,York,Priya\n")});
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
  await expect(page.getByRole("note").filter({hasText:"Some cells in “Organisation” are blank"})).toBeVisible();
  await page.getByRole("button",{name:"Change how Mossy understood my files"}).click();
  await expect(page.locator(".ml-add-understanding-row")).toContainText("Some cells in “Organisation” are blank");
  await expect(page.getByRole("checkbox",{name:/Blank cells in “Organisation” mean the same/})).not.toBeChecked();
});

test("a spending ledger becomes payments joined to their suppliers",async({page},info)=>{
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-drop input[type=file]").setInputFiles({name:"spending.csv",mimeType:"text/csv",
    buffer:Buffer.from("Date,Supplier,Category,Gross\n2024-04-01,Acorn Print,Printing,120.00\n2024-05-02,Acorn Print,Printing,300.00\n2024-05-02,ACORN PRINT LTD,Printing,96.00\n")});
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
  await expect(page.locator(".ml-add-totals")).toContainText("5");
  await page.getByRole("button",{name:"Change how Mossy understood my files"}).click();
  await expect(page.getByRole("combobox",{name:"Name column"}).locator("option:checked")).toHaveText("Supplier and Date");
  expect((await axe(page)).violations).toEqual([]);
  await page.getByRole("button",{name:/Check what this adds/}).click();
  await page.getByRole("button",{name:"Preview my map"}).click();
  await page.getByRole("button",{name:"Keep this map"}).click();
  if(info.project.name.includes("mobile"))return;
  // From one payment, its supplier shows every payment to them.
  await page.locator(".ml-search input").fill("Acorn Print");
  await page.locator(".ml-data-toggle").click();
  await page.locator(".ml-data-table tbody tr").filter({hasText:"Acorn Print · 2024-04-01"}).locator(".ml-data-locate").click();
  const panel=page.locator(".ml-inspector");
  await expect(panel.locator("h2")).toHaveText("Acorn Print · 2024-04-01");
  await panel.getByRole("button",{name:/^Acorn Print/}).first().click();
  await expect(panel.locator("h2")).toHaveText("Acorn Print");
  await expect(panel).toContainText("Acorn Print · 2024-04-01");
  await expect(panel).toContainText("Acorn Print · 2024-05-02");
});

test("dates that could go either way say how they were read, and can be changed",async({page},info)=>{
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-drop input[type=file]").setInputFiles({name:"links.csv",mimeType:"text/csv",
    buffer:Buffer.from("From,To,Relationship,Date\nMill Shed,Tide House,lent a van to,03/04/2024\nTide House,Canal Yard,lent tools to,05/06/2024\n")});
  const note=page.getByRole("note").filter({hasText:"day or the month first"});
  await expect(note).toContainText("read 03/04/2024 as 3 April 2024");
  expect((await axe(page)).violations).toEqual([]);
  await page.getByRole("button",{name:"Change how Mossy understood my files"}).click();
  const order=page.getByRole("combobox",{name:/Dates/});
  await expect(order.locator("option:checked")).toHaveText("The day first: 03/04/2024 is 3 April 2024");
  await order.selectOption("mdy");
  expect((await axe(page)).violations).toEqual([]);
  await page.getByRole("button",{name:/Check what this adds/}).click();
  await expect(page.getByRole("heading",{name:"Ready to explore"})).toBeVisible();
  await expect(note).toHaveCount(0);
  await page.getByRole("button",{name:"Preview my map"}).click();
  await page.getByRole("button",{name:"Keep this map"}).click();
  if(info.project.name.includes("mobile"))return;
  await expect(page.getByRole("img",{name:/Recorded relationships per month: Mar 2024 1, May 2024 1/})).toBeVisible();
});

test("a new map names what stands out in it",async({page})=>{
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-drop input[type=file]").setInputFiles({name:"spend.csv",mimeType:"text/csv",
    buffer:Buffer.from("Date,Supplier,Amount\n13/04/2024,Acorn Print,£120\n14/04/2024,Fern Foods,£340\n15/04/2024,Acorn Print,£300\n02/05/2024,Tide House,tbc\n")});
  await page.getByRole("button",{name:"Preview my map"}).click();
  await page.getByRole("button",{name:"Keep this map"}).click();
  const panel=page.getByLabel("What Mossy found");
  await expect(panel).toContainText("Acorn Print has the biggest total of any supplier");
  await expect(panel).toContainText("£420 of £760 (55%) across 2 payments, added up from “Amount”. 1 row has no amount Mossy could read.");
  await expect(panel).toContainText("April 2024 was the busiest month");
  const issues=await new AxeBuilder({page}).include(".ml-findings").withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();
  expect(issues.violations).toEqual([]);
  await panel.getByRole("button",{name:/Explore Acorn Print/}).click();
  await expect(page.locator(".ml-inspector h2")).toHaveText("Acorn Print");
});

test("the rows behind a finding open, add up, and lead back",async({page},info)=>{
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-drop input[type=file]").setInputFiles({name:"spend.csv",mimeType:"text/csv",
    buffer:Buffer.from("Date,Supplier,Amount\n13/04/2024,Acorn Print,£120\n14/04/2024,Fern Foods,£340\n15/04/2024,Acorn Print,£300\n02/05/2024,Tide House,tbc\n03/05/2024,Acorn Print Ltd,£5\n")});
  await page.getByRole("button",{name:"Preview my map"}).click();
  await page.getByRole("button",{name:"Keep this map"}).click();
  const open=page.getByRole("button",{name:/^See the 2 payments: Acorn Print/});
  await open.click();
  const panel=page.locator(".ml-rows");
  await expect(panel.getByRole("heading",{name:"Acorn Print has the biggest total of any supplier"})).toBeFocused();
  const rows=panel.getByRole("list",{name:"payments counted"}).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("£300");
  await expect(panel.locator(".ml-rows-total")).toHaveText("Total£420");
  await rows.first().locator("summary").click();
  await expect(rows.first()).toContainText("spend.csv, row 4");
  await expect(rows.first().locator("dl")).toContainText("15/04/2024");
  await panel.getByText("Not counted: no amount Mossy could read · 1").click();
  await expect(panel).toContainText("tbc");
  await expect(panel.locator(".ml-rows-note")).toContainText("“Acorn Print Ltd” may be the same as “Acorn Print”");
  await expect(panel).toContainText("Picked out in the network.");
  const issues=await new AxeBuilder({page}).include(".ml-rows").withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();
  expect(issues.violations).toEqual([]);
  if(!info.project.name.includes("mobile")){
    // Opening a record from the list comes back to the list.
    await rows.first().getByRole("button").first().click();
    await expect(page.locator(".ml-inspector h2")).toHaveText("Acorn Print · 15/04/2024");
    await page.getByRole("button",{name:"Back to findings"}).click();
    await expect(panel).toBeVisible();
  }
  await panel.getByRole("button",{name:/What Mossy found/}).click();
  await expect(open).toBeFocused();
});

test("a plain list of dated events fills the timeline and compares whole years",async({page},info)=>{
  const rows=["Opening night,10/12/2022",...Array.from({length:4},(_,i)=>`Workshop ${i+1},1${i}/0${i+2}/2023`),...Array.from({length:9},(_,i)=>`Repair day ${i+1},1${i}/0${i+1}/2024`),"New year walk,13/01/2025"];
  await page.goto("/");
  await page.getByRole("button",{name:/Add your data/}).click();
  await page.locator(".ml-add-drop input[type=file]").setInputFiles({name:"events.csv",mimeType:"text/csv",
    buffer:Buffer.from("Event,Event date\n"+rows.join("\n")+"\n")});
  await page.getByRole("button",{name:"Preview my map"}).click();
  await page.getByRole("button",{name:"Keep this map"}).click();
  const timeline=page.getByRole("region",{name:"Timeline",exact:true});
  await expect(timeline).toBeVisible();
  await expect(timeline.locator(".ml-lane-label").filter({hasText:"Records by “Event date”"})).toContainText("15");
  await expect(timeline.locator(".ml-lanes-note")).toContainText("15 dated entries drawn.");
  const issues=await new AxeBuilder({page}).include(".ml-timeline").withTags(["wcag2a","wcag2aa","wcag21aa"]).analyze();
  expect(issues.violations).toEqual([]);
  if(!info.project.name.includes("mobile")){
    await timeline.getByRole("button",{name:"Detail",exact:true}).click();
    await expect(timeline.locator(".ml-lane-mark")).toHaveCount(15);
    await page.getByRole("button",{name:/^See the 13 entries: More dated entries in 2024 than in 2023/}).click();
    const panel=page.locator(".ml-rows");
    await expect(panel).toContainText("9, up from 4.");
    await expect(panel).toContainText("Not counted: dated outside these two years · 2");
    await panel.getByRole("button",{name:/What Mossy found/}).click();
  }
  await timeline.getByRole("combobox",{name:"From year"}).selectOption("2024");
  await page.getByRole("navigation").getByRole("button",{name:"Network"}).or(page.getByRole("button",{name:"Network",exact:true})).first().click();
  await expect(page.locator(".ml-timestrip-head")).toContainText("showing 10 of 15");
});
