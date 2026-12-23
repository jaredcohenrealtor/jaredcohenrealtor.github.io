// Tests the IDX importer's filtering on made-up rows (no real MLS data).
// Run with: npm run test:idx
import assert from "node:assert/strict";
import { parsePipe, transform } from "./idx-import.mjs";

const file = (name, text) => ({ name, ...parsePipe(text) });

const listings = file("idx_sf.txt", [
  "LIST_NO|STATUS|PROP_TYPE|LIST_PRICE|STREET_NO|STREET_NAME|UNIT_NO|TOWN_NUM|ZIP_CODE|NO_BEDROOMS|NO_FULL_BATHS|NO_HALF_BATHS|SQUARE_FEET|REMARKS|PHOTO_COUNT|LIST_AGENT|LIST_OFFICE|FIRM_REMARKS|EXPIRATION_DATE|SHOWING_INSTRUCTIONS|IDX_PARTICIPATION",
  "73400001|ACT|SF|1395000|12|Sample Rd||N1|02461|4|2|1|2650|Sunny colonial|12|A1|O1|secret firm note|2027-06-01|call first|Y",
  "73400002|UAG|CC|689000|40|Example St|3B|B1|02446|2|2|0|1100||5|A2|O1|||||",
  "73400003|SLD|SF|900000|1|Gone Ln||W1|02451|3|1|0|1200||1|A1|O1||||Y",
  "73400004|ACT|SF|750000|5|Far Away Rd||X9|01060|3|1|0|1300||3|A1|O1||||Y",
  "73400005|ACT|RN|3500|7|Rental Way||N1|02458|2|1|0|900||3|A1|O1||||Y",
  "73400006|ACT|SF|1200000|9|Opted Out Ave||N1|02459|4|2|0|2200||3|A1|O1||||N",
  "73400007|NEW|SF|2100000|88|Hill Rd||BOS|02467|5|4|1|4200||20|A2|O2||||Y",
  "73400008|ACT|CC|599000|15|Market St|2|BOS|02135|1|1|0|700||8|A1|O2||||Y",
  "73400009|PCG|MF|1150000||Nameless St||WT|02472|6|3|0|3000||6|A1|O2||||Y",
  "73400010|ACT|SF|980000|3|No Agent Rd||NE|02492|3|2|0|1800||4|ZZ|O1||||Y",
  "73400011|CSO|SF|1000000|4|Coming Soon Rd||N1|02459|3|2|0|1800||4|A1|O1||||Y"
].join("\n"));
const agents = file("agents.txt", "AGENT_ID|AGENT_FIRST_NAME|AGENT_LAST_NAME\nA1|Pat|Example\nA2|Sam|Sample\n");
const offices = file("offices.txt", "OFFICE_ID|OFFICE_NAME\nO1|Castles Unlimited, Inc.\nO2|Other Realty Group\n");
const towns = file("towns.txt", "TOWN_NUM|TOWN_NAME\nN1|Newton\nB1|Brookline\nW1|Waltham\nX9|Northampton\nBOS|Boston\nWT|Watertown\nNE|Needham\n");

const { listings: out, stats } = transform({ listings: [listings], agents: [agents], offices: [offices], towns: [towns] });
const ids = out.map((l) => l.mls);

assert.deepEqual(ids, ["73400008", "73400007", "73400002", "73400001"], "kept listings, newest first");
assert.equal(stats.status, 2, "sold and coming soon dropped");
assert.equal(stats.area, 1, "outside the service area dropped");
assert.equal(stats.type, 1, "rental dropped");
assert.equal(stats.optOut, 1, "opted-out office dropped");
assert.equal(stats.missing, 2, "missing street # / unknown agent dropped");

const first = out.find((l) => l.mls === "73400001");
assert.deepEqual(first, {
  mls: "73400001", status: "Active", type: "Single Family", price: 1395000, street: "12 Sample Rd", town: "Newton",
  areas: ["Newton"], state: "MA", zip: "02461", beds: 4, bathsFull: 2, bathsHalf: 1, sqft: 2650, remarks: "Sunny colonial",
  photos: 12, agent: "Pat Example", office: "Castles Unlimited, Inc."
});
// Prohibited fields never appear, whatever the file holds
const json = JSON.stringify(out);
for (const bad of ["secret firm note", "2027-06-01", "call first"]) assert.ok(!json.includes(bad), "prohibited value leaked: " + bad);
// Boston neighborhoods and Chestnut Hill by ZIP
assert.deepEqual(out.find((l) => l.mls === "73400007").areas, ["Chestnut Hill"]);
assert.deepEqual(out.find((l) => l.mls === "73400008").areas, ["Brighton"]);
assert.equal(out.find((l) => l.mls === "73400008").town, "Boston", "the MLS town is kept as is");
assert.equal(out.find((l) => l.mls === "73400002").unit, "3B");
assert.equal(out.find((l) => l.mls === "73400002").status, "Under Agreement");

// A file missing a mandatory column stops with the headers listed
assert.throws(() => transform({ listings: [file("bad.txt", "LIST_NO|LIST_PRICE\n1|2\n")] }), /Can't find column\(s\) for status/);

console.log(`idx-import tests passed (${out.length} kept of ${stats.read})`);
