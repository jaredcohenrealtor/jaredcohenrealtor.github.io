// Turns an MLS PIN "Manual IDX Download" (Pinergy -> Tools -> IDX Downloads)
// into the home-search data and, with --upload, sends it to the Cloudflare
// Worker (POST /listings/import). Dev-only; run by Jared or RAS. Node 22.
//
//   npm run idx                       # read assets/_source/idx/, write assets/_source/idx/out/listings.json
//   npm run idx -- --upload           # ...and upload it (needs the import key, see below)
//   npm run idx -- --dir <folder> --as-of 2026-12-22T08:00:00-05:00
//
// What it keeps (MLS PIN Rules 10.3, Attachment C):
//   - only listings in the service area (the 10 towns below; Brighton and
//     Allston by ZIP inside Boston, Chestnut Hill by ZIP 02467);
//   - only statuses an IDX site may show, minus sold (active, new, price
//     changed, back on market, extended, reactivated, contingent, under
//     agreement);
//   - only home types: single family, condo, multi-family, land, mobile home
//     (no rentals, commercial or business listings);
//   - never a listing whose office opted out (IDX participation "N"), or
//     one missing a mandatory field (type, status, MLS #, street # and name,
//     town, price, listing office, listing agent).
// Fields are copied by an ALLOW-LIST (FIELDS below): a column that isn't
// mapped there is never copied, so the prohibited fields (Entry Only,
// Expiration Date, Firm Remarks, List Date Received, Public Record, the
// Showing fields, Special Showing Instructions, Type of Listing Agreement)
// can't leak. Values are copied as they are; only codes become labels
// (status, type) and numbers become numbers.
//
// The data never goes into git (assets/_source is gitignored), so old
// listings don't stay in the public repo's history.
//
// The import key: the Worker secret IMPORT_KEY. Keep a copy in
// ~/.config/jaredcohenrealtor/idx-import-key (outside the repo; chmod 600),
// or pass it in the environment as IDX_IMPORT_KEY.
//
// NOTE (2026-12-22): MLS PIN's exact column names weren't available when this
// was written. FIELDS lists likely names (MLS PIN's legacy names first, then
// RESO names). If a mandatory field can't be found, the script stops and
// prints the headers it saw, so the mapping can be fixed from a real file.

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const WORKER = "https://jared-realtor-leads.jaredcohenrealtor.workers.dev";
const KEY_FILE = join(homedir(), ".config", "jaredcohenrealtor", "idx-import-key");
const MAX_AGE_H = 72;

// ---- Allow-list: output field -> possible column names (case-insensitive) ----
export const FIELDS = {
  mls: ["LIST_NO", "LISTING_ID", "MLS_NUM", "MLSNUM", "ListingId"],
  status: ["STATUS", "LIST_STATUS", "StandardStatus", "MlsStatus"],
  type: ["PROP_TYPE", "PROPERTY_TYPE", "PropertyType"],
  price: ["LIST_PRICE", "ListPrice"],
  streetNo: ["STREET_NO", "STREET_NUM", "StreetNumber"],
  streetName: ["STREET_NAME", "StreetName"],
  unit: ["UNIT_NO", "UNIT_NUM", "UnitNumber"],
  town: ["TOWN", "TOWN_NAME", "CITY", "City"],
  townCode: ["TOWN_NUM", "TOWN_CODE", "TOWN_ID"],
  neighborhood: ["NEIGHBORHOOD", "AREA", "AREA_NAME", "MLSAreaMinor", "SubdivisionName"],
  state: ["STATE", "StateOrProvince"],
  zip: ["ZIP_CODE", "ZIP", "PostalCode"],
  beds: ["NO_BEDROOMS", "BEDROOMS", "BedroomsTotal"],
  bathsFull: ["NO_FULL_BATHS", "FULL_BATHS", "BathroomsFull"],
  bathsHalf: ["NO_HALF_BATHS", "HALF_BATHS", "BathroomsHalf"],
  sqft: ["SQUARE_FEET", "SQFT", "LivingArea"],
  acres: ["ACRE", "ACRES", "LotSizeAcres"],
  yearBuilt: ["YEAR_BUILT", "YearBuilt"],
  style: ["STYLE", "ArchitecturalStyle"],
  remarks: ["REMARKS", "PUBLIC_REMARKS", "PublicRemarks"],
  photos: ["PHOTO_COUNT", "PHOTOS", "PhotosCount"],
  agentId: ["LIST_AGENT", "LIST_AGENT_ID", "ListAgentMlsId"],
  agentName: ["LIST_AGENT_NAME", "ListAgentFullName"],
  officeId: ["LIST_OFFICE", "LIST_OFFICE_ID", "ListOfficeMlsId"],
  officeName: ["LIST_OFFICE_NAME", "ListOfficeName"],
  idx: ["IDX_PARTICIPATION", "IDX", "IDXParticipationYN", "InternetEntireListingDisplayYN"]
};
const ROSTER = {
  agentId: ["AGENT_ID", "LIST_AGENT", "MemberMlsId"],
  agentFirst: ["AGENT_FIRST_NAME", "FIRST_NAME", "MemberFirstName"],
  agentLast: ["AGENT_LAST_NAME", "LAST_NAME", "MemberLastName"],
  agentName: ["AGENT_NAME", "FULL_NAME", "MemberFullName"],
  officeId: ["OFFICE_ID", "LIST_OFFICE", "OfficeMlsId"],
  officeName: ["OFFICE_NAME", "OfficeName"],
  townCode: ["TOWN_NUM", "TOWN_CODE", "TOWN_ID"],
  townName: ["TOWN_NAME", "TOWN", "LONG"]
};

export const STATUSES = {
  NEW: "New", ACT: "Active", PCG: "Price Changed", BOM: "Back on Market", EXT: "Extended",
  RAC: "Reactivated", CTG: "Contingent", UAG: "Under Agreement"
};
export const TYPES = { SF: "Single Family", CC: "Condominium", MF: "Multi-Family", LD: "Land", MH: "Mobile Home" };

// The service area (CLAUDE.md "Brand facts"). Matched on the MLS town, plus
// ZIPs for the Boston neighborhoods and Chestnut Hill (which spans Newton,
// Brookline and Boston).
const TOWNS = ["Newton", "Needham", "Brookline", "Natick", "Waltham", "Watertown", "Wellesley"];
const ZIP_AREAS = { "02135": "Brighton", "02134": "Allston", "02163": "Allston", "02467": "Chestnut Hill" };
export const AREAS = ["Newton", "Needham", "Brookline", "Chestnut Hill", "Natick", "Waltham", "Brighton", "Allston", "Watertown", "Wellesley"];

// ---- Parsing -------------------------------------------------------------
export function parsePipe(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n").filter((l) => l.trim());
  if (!lines.length) return { headers: [], rows: [] };
  const headers = lines[0].split("|").map((h) => h.trim());
  const rows = lines.slice(1).map((line) => {
    const cells = line.split("|");
    const row = {};
    headers.forEach((h, i) => { row[h.toUpperCase()] = (cells[i] ?? "").trim(); });
    return row;
  });
  return { headers, rows };
}

// Which column (if any) holds each field
export function mapColumns(headers, spec) {
  const upper = new Set(headers.map((h) => h.toUpperCase()));
  const map = {};
  for (const [field, names] of Object.entries(spec)) {
    const hit = names.find((n) => upper.has(n.toUpperCase()));
    if (hit) map[field] = hit.toUpperCase();
  }
  return map;
}

const num = (v) => {
  if (v === undefined || v === null || String(v).trim() === "") return null;
  const n = Number(String(v).replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const str = (v) => (v === undefined || v === null || String(v).trim() === "" ? null : String(v).trim());
const optedOut = (v) => v !== undefined && /^(n|no|false|0)$/i.test(String(v).trim());

function areasOf(town, zip) {
  const out = [];
  const t = TOWNS.find((x) => x.toLowerCase() === String(town || "").toLowerCase());
  if (t) out.push(t);
  const z = String(zip || "").slice(0, 5);
  if (ZIP_AREAS[z] && !out.includes(ZIP_AREAS[z])) out.push(ZIP_AREAS[z]);
  return out;
}

// ---- The transform (pure; tested by scripts/test-idx-import.mjs) ----------
export function transform({ listings, agents = [], offices = [], towns = [] }) {
  const stats = { read: 0, kept: 0, area: 0, status: 0, type: 0, optOut: 0, missing: 0, missingWhich: {} };
  const out = [];
  const lookup = (rows, idKey, nameOf) => new Map(rows.map((r) => [r[idKey], nameOf(r)]));

  for (const file of listings) {
    const m = mapColumns(file.headers, FIELDS);
    const need = ["mls", "status", "type", "price", "streetNo", "streetName"];
    const lacking = need.filter((f) => !m[f])
      .concat(m.town || m.townCode ? [] : ["town"])
      .concat(m.agentName || m.agentId ? [] : ["agent"])
      .concat(m.officeName || m.officeId ? [] : ["office"]);
    if (lacking.length) {
      const e = new Error(`Can't find column(s) for ${lacking.join(", ")} in ${file.name}.\n` +
        `Headers seen: ${file.headers.join(" | ")}\nAdd the right names to FIELDS in scripts/idx-import.mjs.`);
      e.code = "MAPPING";
      throw e;
    }

    const agentMap = agents.length ? (() => {
      const r = mapColumns(agents[0].headers, ROSTER);
      return lookup(agents.flatMap((f) => f.rows), r.agentId, (row) =>
        str(row[r.agentName]) || [str(row[r.agentFirst]), str(row[r.agentLast])].filter(Boolean).join(" ") || null);
    })() : new Map();
    const officeMap = offices.length ? (() => {
      const r = mapColumns(offices[0].headers, ROSTER);
      return lookup(offices.flatMap((f) => f.rows), r.officeId, (row) => str(row[r.officeName]));
    })() : new Map();
    const townMap = towns.length ? (() => {
      const r = mapColumns(towns[0].headers, ROSTER);
      return lookup(towns.flatMap((f) => f.rows), r.townCode, (row) => str(row[r.townName]));
    })() : new Map();

    for (const row of file.rows) {
      stats.read++;
      const get = (f) => (m[f] ? row[m[f]] : undefined);

      if (m.idx && optedOut(get("idx"))) { stats.optOut++; continue; }

      const statusCode = String(get("status") || "").toUpperCase();
      const status = STATUSES[statusCode] || (Object.values(STATUSES).find((s) => s.toLowerCase() === statusCode.toLowerCase()));
      if (!status) { stats.status++; continue; }

      const typeCode = String(get("type") || "").toUpperCase();
      const type = TYPES[typeCode] || Object.values(TYPES).find((t) => t.toLowerCase() === typeCode.toLowerCase());
      if (!type) { stats.type++; continue; }

      const town = str(get("town")) || townMap.get(get("townCode")) || null;
      const zip = str(get("zip"));
      const areas = areasOf(town, zip);
      if (!areas.length) { stats.area++; continue; }

      const listing = {
        mls: str(get("mls")),
        status,
        type,
        price: num(get("price")),
        street: [str(get("streetNo")), str(get("streetName"))].filter(Boolean).join(" ") || null,
        unit: str(get("unit")),
        town,
        neighborhood: str(get("neighborhood")),
        areas,
        state: str(get("state")) || "MA",
        zip,
        beds: num(get("beds")),
        bathsFull: num(get("bathsFull")),
        bathsHalf: num(get("bathsHalf")),
        sqft: num(get("sqft")),
        acres: num(get("acres")),
        yearBuilt: num(get("yearBuilt")),
        style: str(get("style")),
        remarks: str(get("remarks")),
        photos: num(get("photos")) || 0,
        agent: str(get("agentName")) || agentMap.get(get("agentId")) || null,
        office: str(get("officeName")) || officeMap.get(get("officeId")) || null
      };

      const missing = ["mls", "price", "street", "town", "agent", "office"].filter((k) => listing[k] === null);
      if (!str(get("streetNo"))) missing.push("street #");
      if (missing.length) {
        stats.missing++;
        for (const k of missing) stats.missingWhich[k] = (stats.missingWhich[k] || 0) + 1;
        continue;
      }

      // Drop empty optional fields to keep the file small
      for (const k of Object.keys(listing)) if (listing[k] === null) delete listing[k];
      out.push(listing);
      stats.kept++;
    }
  }

  // Newest first by default (MLS numbers rise over time)
  out.sort((a, b) => Number(b.mls) - Number(a.mls));
  return { listings: out, stats };
}

// ---- File handling -------------------------------------------------------
function classify(file) {
  const has = (spec) => Object.keys(mapColumns(file.headers, spec));
  const f = has(FIELDS);
  if (f.includes("mls") && f.includes("price")) return "listings";
  const r = has(ROSTER);
  if (r.includes("agentId") && (r.includes("agentName") || r.includes("agentLast"))) return "agents";
  if (r.includes("officeId") && r.includes("officeName")) return "offices";
  if (r.includes("townCode") && r.includes("townName")) return "towns";
  return null;
}

function readFolder(dir) {
  const groups = { listings: [], agents: [], offices: [], towns: [] };
  let oldest = Infinity;
  for (const name of readdirSync(dir).filter((n) => /\.(txt|csv|psv)$/i.test(n)).sort()) {
    const path = join(dir, name);
    const parsed = parsePipe(readFileSync(path, "latin1"));
    const kind = classify(parsed.headers.length ? parsed : { headers: [] });
    if (!kind) { console.log(`  skip  ${name} (not recognized)`); continue; }
    groups[kind].push({ name, ...parsed });
    if (kind === "listings") oldest = Math.min(oldest, statSync(path).mtimeMs);
    console.log(`  read  ${name} as ${kind} (${parsed.rows.length} rows)`);
  }
  return { groups, downloadedAt: Number.isFinite(oldest) ? new Date(oldest) : null };
}

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main() {
  const dir = arg("--dir") || join(ROOT, "assets", "_source", "idx");
  if (!existsSync(dir)) {
    console.error(`No folder ${dir}. Put the Pinergy IDX download files (and the agent/office rosters) there.`);
    process.exit(1);
  }
  console.log(`Reading ${dir}`);
  const { groups, downloadedAt } = readFolder(dir);
  if (!groups.listings.length) {
    console.error("No listings file found (a file whose header has an MLS number and a list price).");
    process.exit(1);
  }

  // When the data was downloaded: --as-of, else the listing files' date
  const asOf = arg("--as-of") ? new Date(arg("--as-of")) : downloadedAt;
  if (!asOf || Number.isNaN(asOf.getTime())) { console.error("Can't tell when the data was downloaded; pass --as-of."); process.exit(1); }
  const ageH = (Date.now() - asOf.getTime()) / 36e5;
  if (ageH > MAX_AGE_H) {
    console.error(`The download is ${ageH.toFixed(0)} hours old; MLS PIN allows at most ${MAX_AGE_H}. Download it again.`);
    process.exit(1);
  }

  let result;
  try {
    result = transform(groups);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  const { listings, stats } = result;
  console.log(`\nKept ${stats.kept} of ${stats.read}: dropped ${stats.area} outside the towns, ${stats.status} by status, ` +
    `${stats.type} by type, ${stats.optOut} opted out, ${stats.missing} missing a required field` +
    (stats.missing ? ` (${Object.entries(stats.missingWhich).map(([k, v]) => `${k}: ${v}`).join(", ")})` : "") + ".");
  const byArea = Object.fromEntries(AREAS.map((a) => [a, listings.filter((l) => l.areas.includes(a)).length]));
  console.log("By town:", Object.entries(byArea).map(([a, n]) => `${a} ${n}`).join(", "));

  const payload = { dataAsOf: asOf.toISOString(), source: "MLS PIN IDX download", listings };
  const body = JSON.stringify(payload);
  const outDir = join(dir, "out");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "listings.json"), body);
  console.log(`Wrote ${join(outDir, "listings.json")} (${(body.length / 1024).toFixed(0)} KB).`);

  if (!process.argv.includes("--upload")) {
    console.log("Not uploaded (add --upload to send it to the site).");
    return;
  }
  const key = process.env.IDX_IMPORT_KEY || (existsSync(KEY_FILE) ? readFileSync(KEY_FILE, "utf8").trim() : "");
  if (!key) { console.error(`No import key: put it in ${KEY_FILE} or IDX_IMPORT_KEY.`); process.exit(1); }
  const res = await fetch(`${WORKER}/listings/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body
  });
  const text = await res.text();
  if (!res.ok) { console.error(`Upload failed: ${res.status} ${text}`); process.exit(1); }
  console.log(`Uploaded: ${text}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
