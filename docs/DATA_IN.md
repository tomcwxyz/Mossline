# Getting data in

Mossline has one way in for every kind of file: **Add data**, from the atlas
menu, the front page or Advanced tools. A 360Giving download, the Charity
Commission register, a Companies House extract, a Kumu export and an ordinary
spreadsheet all go through the same engine. There are no separate importers.

## How it works

1. **Files become tables.** CSV, tab-separated text, Excel (`.xlsx`) and JSON
   are read into plain tables: headings and rows of text. A workbook gives a
   table per sheet; a JSON file gives a table per array of objects, with nested
   values flattened to dotted keys (`recipientOrganization.0.name`).
   (`packages/graph-core/src/sources/tables.ts`, `xlsx.ts`)
   Messy sheets are read the same way (`findHeadingRow`):
   - **Headings below a title.** When the first rows are mostly empty (a report
     title, a date) and a fuller row of words follows, that row holds the
     headings. The rows above are shown, never used as records, and the person
     can choose another row.
   - **Totals and notes.** A row such as `TOTAL,,£25,000` whose other cells are
     only figures, or a lone `Source: …` under the table, is left out and
     counted with its reason.
   - **Blank means the same as above** (`same-as-above.ts`). Merged Excel cells
     and ditto marks (`"`, *ditto*, *as above*) always repeat the row above.
     Blank cells are read that way only when a leading column is plainly written
     once per group: at least a quarter of its cells are blank, its names are
     hardly ever repeated in full, and every row beneath still says something of
     its own. Otherwise they stay blank and the review says so. The person can turn each column on or off.
     A blank row or a new name to the left stops the repeating. In a layout
     Mossy knows, such as 360Giving, a blank stays blank. Each receipt lists the
     cells its row left out. Rows that leave out their own record's name go on
     describing that record, so they are added to it.
   - **Excel dates.** Excel keeps a date as a number (45383) and shows it as a
     date through the cell's style. Those cells are read as `2024-04-01`.
   - **Dates as typed** (`packages/graph-core/src/dates.ts`). `1st April 2024`,
     `01-Apr-24` and `April 2024` are read as they stand. `01/04/2024` could be
     April or January: one date such as `25/04/2024` settles it for the table.
     When nothing does, or the file holds both kinds, Mossy reads the day first
     (or the commoner kind), says so on the review screen, and the person can
     change it. The link keeps the date as written, with `Date read as` beside
     it. A date is never made more exact than its source: a month stays a month.
     In a plain list, where no link carries the date, the record keeps both.
   - **Older text files.** Files that are not UTF-8 are read as Windows text or
     UTF-16, worked out from their bytes (`text.ts`), so accents survive. The
     review says when a file was read as older Windows text.
2. **A shape says what a row means.** A shape is plain data (`shape.ts`): which
   records a row names, which columns are identifiers, places, tags or grant
   details, and which links it records. Built-in shapes (`builtin.ts`) cover
   360Giving, the Charity Commission register tables, Companies House and Kumu.
   Anything else gets a suggested shape from its headings (`recognise.ts`):
   grants, a list of records, rows naming several records, or a links table.
   A column whose heading says it connects (*Partner organisations*, *Works
   with*, *Reports to*, *Depends on*) and whose cells hold names becomes one
   link per name, called what the heading calls it. Names split on `;`, `|` or
   new lines, or on commas when there are none of those; names the table uses
   elsewhere are never cut in two. A listed name means the row about it when
   there is exactly one, otherwise it is a record of its own. A person can turn
   each list off.
   **Grids of ticks** (who came to what) link each row to the columns it ticks.
   Two columns of crosses or ticks are enough; yes/no and 1/0 columns must fill
   most of the table, because forms use them for consent and membership. The
   link says *attended* only when the file does, otherwise *ticked for*.
   **Figures by year** with a column naming the measure (*Indicator*, *KPI*)
   link each area or organisation to what was measured, with the figures on the
   link. Without a measure column they stay on the record. The record panel
   draws them (`series.ts`): a missing year is a gap, never a zero.
   **Spending** (a supplier or payee, a date and an amount on every row) makes
   each row a payment named *Supplier · date*, linked to one record for its
   supplier. The link is called what the file calls it (*supplier*, *payee*),
   because a row may be an invoice, an order or a payment. A table whose rows
   have names or titles of their own, such as a register of contracts, is not
   read this way.
   The person can pick another reading, change the name column and type, or
   leave a table out.
3. **Records join on identifiers, never on names** (`engine.ts`). Charity and
   company numbers are normalised to [org-id](https://org-id.guide) form
   (`GB-CHC-`, `GB-SC-`, `GB-NIC-`, `GB-COH-`; `identifiers.ts`), so a recipient
   in a 360Giving file, the same organisation in the register and its company
   record become one record with three receipts. Records with the same name
   but no shared identifier are listed for the person to merge or keep apart;
   people are never listed this way.
   - **Within a file, a row is a record.** Two rows with the same name but
     different details stay two records: two payments on one date, two grants
     called "Core costs", two people called Sam Smith. Identical rows are shown
     once and counted.
   - **A file's own ID** (1, 2, 3…) joins rows only when the name agrees too,
     because unrelated files often use the same numbers. A link to an ID that
     means different things in different files is reported, not guessed.
   - **Named once:** a funder, or an organisation or project listed once per
     partner, is one record per name within its table. Its links carry each
     row's details.
   - **Every row is accounted for.** The report counts rows left out (with a
     reason), exact repeats, rows combined on an identifier, rows with a blank
     name, and names kept apart. `packages/graph-core/test/row-accounting.test.ts`
     holds these promises.
   - **Look-alike names are a question, not a join** (`matching.ts`). In the map,
     *Are these the same?* lists names that match apart from case, accents,
     “Ltd”, word order, “Trust”, one letter, or initials. The approach borrows
     from [Splink](https://github.com/moj-analytical-services/splink), which we
     don't use directly: it is Python, and says it isn't designed for a single
     name column. From it come three ideas: a word many names share is weak
     evidence, a shared postcode, email, website or phone backs up a weaker
     match, and every question gives its reasons. There is no percentage.
     Different registered numbers, a recorded link between the two, or numbers
     in the names that differ rule a question out. People are only asked about
     when a contact detail agrees too. Answers are `merge-nodes` and
     `keep-apart` changes (`edits.ts`), so they can be undone, are shared with a
     shared map, and still apply when the same file is added again.
     Pairs ticked on the import screen become the same `merge-nodes` changes,
     and pairs already answered are not listed again. A story that points to a
     combined record follows it (`followMerged` in `stories.ts`) without being
     rewritten, so undoing puts the story back too.
4. **Relationship-only input.** A standalone table containing `From`, `To` and relationship names can create a map even without a separate elements sheet. Each explicit endpoint name becomes a minimal, source-mentioned record of type `other` with its own receipt; it is **not** a verified person or organisation. If the batch also has real records, unmatched or ambiguous links are left unresolved for review rather than fabricating extra entities. Repeated names are linked within their source table only, not globally merged by name. Generic rows naming several things get neutral `listed together in source` links, never automatically `works with`, `delivers` or `funded by` claims.
5. **Two ways to use a table.** *Add as records* brings every row in. *Fill in*
   uses only rows about records already in the map or added from another file
   in the same batch: themes from the register's classification table, company
   status, trustees of organisations you have. Register tables default to fill
   in when there are other records to fill.
6. **Grants** become funder → grant → recipient, the form the Funding lens
   reads (`mosslineFundingGrant`, `amountAwarded`, `awardDate`; edges
   `awarded` and `awarded to`). Grants to individuals are left out.
7. **Receipts.** Every record keeps one receipt per source row it came from
   (file, row number, shape and the row's values), and its identifiers. The
   record panel lists them under *Where this comes from*.
8. **Check, then save.** Nothing is saved until the person has seen what each
   file adds, what joined, what was skipped and why, and where it goes: added
   to the open map or a new map.

Very large text files (over 40 MB, such as the full register) are streamed in
the worker and only rows naming one of the map's identifiers are kept
(`stream.ts`). An 84 MB register file fills in a map in about five seconds.

## Places

A record's own coordinates always win. Otherwise its postcode gives an
**approximate** place at the middle of its postcode sector (or district),
from `apps/web/public/geo/postcode-sectors.json`. Approximate places are
stored apart from source data (`Approximate location`), drawn as hollow
marks on the map, and described in the record panel. A grant is never placed
at its recipient's postcode; only a record's own postcode places it.

Each sector also carries the town and region most of its postcodes are in
(OS Open Names), so a record can be grouped by *Place* without guessing from
its name.

Exact positions are available from [postcodes.io](https://postcodes.io), but
only when the person asks and agrees: the postcodes (nothing else) leave the
device.

The sector file is built from the ONS Postcode Directory by
`scripts/build-postcode-sectors.mjs` (input: the `uk-address-lookup` npm
package's data file, February 2026 edition). Northern Ireland (BT) postcodes
are left out because their positions are not openly licensed for
redistribution. Attribution, shown wherever approximate places are used:

> Contains OS data © Crown copyright and database right 2026. Contains Royal
> Mail data © Royal Mail copyright and database right 2026. Contains National
> Statistics data © Crown copyright and database right 2026. Source: Office
> for National Statistics licensed under the Open Government Licence v.3.0.

## Large maps of grants

A regional GrantNav download can hold thousands of grants. The lenses adapt
rather than drawing every award as a mark:

- **Grants as links.** Network and Themes draw each funder → recipient pair
  once, as a recorded link carrying its number of grants and total
  (`grantsAsLinks`). The grants stay in the map, Browse records and the
  record panel; *Each grant as a record* switches back.
- **Group by.** Themes, the Funding lens's middle column, Timeline rows and the
  record panel use one chosen grouping (`groupings.ts`): source tags,
  programme, place, main funder, or **suggested topics**. Topics come from a
  small, readable word guide applied to titles and descriptions; they are
  marked as suggestions and never shown by default when the file's own
  tags or programmes cover enough of the map.
- **Funding** names the ten largest funders and eight largest groups and
  places, and adds the rest up as one row rather than leaving them out.
  Phones get ranked bars. Choosing a funder shows its grants by recipient,
  group and place.
- **Dated records** (`own-dates.ts`). A record's own date goes on the timeline,
  and in the year filter, unless a link from the same row or with the same date
  already shows it. A record whose rows give several dates is not placed, and the
  timeline says so.
- **Timeline** reads by month when the dates fall within a year or two, and
  busy rows become bars per month (sized by money) instead of one mark per
  grant.

`data/generators/large-grants.mjs` writes an invented 4,178-grant file for
checking this; `apps/web/e2e/add-data.spec.ts` uses it.

## Sample files

`apps/web/public/samples/` holds small files in the real layouts of each
source, written by `data/generators/source-samples.mjs`. Every organisation,
person, number and grant in them is invented; charity numbers (`199xxxx`,
`SC0999xx`) and company numbers (`990000xx`) are outside the ranges the
registers have issued. *Try it with sample files* in Add data uses them, as do
`packages/graph-core/test/sources.test.ts` and `apps/web/e2e/add-data.spec.ts`.

## The mess test

`packages/graph-core/test/mess/` holds invented messy files: titles above the
headings, grids of ticks, merged cells, ditto marks, blanks, old encodings,
the same organisation typed three ways. Beside each is a `.reads.txt` saying in
plain words what Mossy should make of it. `test/mess.test.ts` checks every one
on every change, and that adding the same file twice adds nothing.

To add a mess: put an **invented** file in the folder (never a real export), run
`MESS_WRITE=1 npx tsx --test packages/graph-core/test/mess.test.ts` to write its `.reads.txt`,
then read that file against the original. Commit it only when it is right; it is
what later changes are held to. If it is wrong, fix the reader, not the file.

## Adding a source

Write a shape, not an importer. Add it to `BUILT_IN_SHAPES` with `match`
headings that recognise the table, a sentence saying what a row is, and tests
using an invented sample in the source's real layout. If a shape cannot say
what the source means, extend the shape schema and engine so every source
benefits.

## Not yet

- Live lookups from the Charity Commission or Companies House APIs.
- Saving a person's adjusted shape for reuse.
- Older `.xls` workbooks (save as `.xlsx` or CSV).

## What stands out

When a map opens, `packages/graph-core/src/stands-out.ts` names what is
particular to it: the supplier with the biggest total, who gave or received the
most, a record that is the only link between two groups, the busiest month or
year, the most connected record and the most common tag. Each is a sum or count
over recorded rows. Nothing is said when the data is thin or nothing is clearly
ahead. A money total names the column it added up (tax-inclusive first), counts
exact repeats once, never mixes currencies or kinds of column, and says how many
rows it had to leave out.

"See the rows" opens exactly what each point counted, with the file, row and
every value, and lists what was left out and why. The rows come from the same
calculation as the figure, so the two can't disagree. The network picks out the
same records and links.

One year is compared with the year before only when the same file covers both
from start to end, judged by dates at or just beyond each end. Monthly spending
files that follow on without a gap or an overlap count as one file. Years run
from January, or from April when only that gives two complete years. Changes
under 10%, or of fewer than three, are not pointed out. The comparison counts
rows; it does not compare money or say why anything changed.
