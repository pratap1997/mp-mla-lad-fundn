// ─────────────────────────────────────────────────────────────────────────────
// State registry + canonical data model.
//
// Every state publishes its MLA-LAD data in its own shape: Uttar Pradesh gives
// Hindi column headers and one blob field holding name + constituency, while
// Rajasthan gives flat English columns from an ASP.NET dashboard. Rather than
// teaching every section about every state, each state declares an `adapt`
// function that converts one source row into the canonical FundRow below, plus
// a `capabilities` map saying which datasets it actually has.
//
// Adding a state should mean: drop its CSV in public/data/, add one entry to
// STATES, and write its adapter. No section code should need to change.
// ─────────────────────────────────────────────────────────────────────────────

import { normConst, normKey, num, numOrNull } from './norm.js';
import { ladAcKey, acKeyFromEnglish } from './lad-join.js';

/**
 * @typedef {Object} FundRow            Canonical, state-independent fund record.
 * @property {string}  stateCode
 * @property {string}  seatKey          Stable per-state seat id (see adapters).
 * @property {string}  house            "Vidhan Sabha" | "Vidhan Parishad" | scheme
 * @property {string}  year             Financial year, e.g. "2024-25"
 * @property {string}  district
 * @property {string}  memberName       Best available display name
 * @property {string}  constituency     Display constituency ('' for MLCs)
 * @property {?number} allocated        Lakhs, or null when the state does not publish it
 * @property {number}  sanctioned       Lakhs
 * @property {?number} spent            Lakhs, or null when the state does not publish it
 * @property {?number} remaining        Lakhs
 * @property {?number} opening          Lakhs
 * @property {?number} committed        Lakhs
 * @property {Object}  raw              The original row, for CSV export
 */

// Every dataset is served from this site's own public/data/. Fetching the fund
// CSVs from raw.githubusercontent.com used to put a rate-limited third party on
// the critical path of the first paint; a copy in public/data/ is cached by the
// same CDN as the rest of the page.

/** Strips the leading serial number UP puts in front of names. */
function stripSerial(raw) {
  const m = (raw || '').match(/^\d+\s+(.+)$/);
  return m ? m[1] : (raw || '');
}

/**
 * Split UP's combined field into its parts. The portal writes one string:
 *   "ठाकुर रामवीर सिंह (29 विo सo कुन्दरकी	)"   — an assembly seat
 *   "डॉ0 आकाश अग्रवाल ( आगरा - खण्ड शिक्षक)"      — a council seat, no number
 * Whitespace inside is irregular (stray tabs, double spaces), so the pattern
 * is deliberately loose about it.
 */
function splitUpMember(raw) {
  const blob = stripSerial((raw || '').trim());
  const seat = blob.match(/^(.*?)\s*\(\s*(\d+)\s*\S*\s*\S*\s*([^)]*?)\s*\)\s*$/);
  if (seat) return { name: seat[1].trim(), acNumber: seat[2], constituency: seat[3].trim() };
  const council = blob.match(/^(.*?)\s*\(\s*([^)]*?)\s*\)\s*$/);
  if (council) return { name: council[1].trim(), acNumber: null, constituency: council[2].trim() };
  return { name: blob, acNumber: null, constituency: '' };
}

// ── Adapters ────────────────────────────────────────────────────────────────

/**
 * Uttar Pradesh (mlaladsup.in). One row per member per financial year.
 * Seat key is the assembly-constituency number parsed out of the name blob —
 * the only stable identifier in this dataset (see lad-join.js). MLC rows have
 * no constituency, so they key on their own name.
 */
function adaptUP(r) {
  const blob = r['MLA Name & Constituency'] || '';
  const ac = ladAcKey(blob);
  const house = r['House'] || '';
  const { name, constituency } = splitUpMember(blob);
  return {
    stateCode: 'UP',
    seatKey: ac ? `ac:${ac}` : `mlc:${normKey(stripSerial(blob))}`,
    house: house.includes('Parishad') ? 'Vidhan Parishad' : 'Vidhan Sabha',
    year: r['Year Label'] || r['Financial Year'] || '',
    district: (r['Nodal District'] || '').trim(),
    memberName: name,
    constituency: ac ? `${ac}-${constituency}` : constituency,
    allocated: num(r['Allocated Funds (Lakhs)']),
    sanctioned: num(r['Sanctioned Amount (Lakhs)']),
    spent: numOrNull(r['Expenditure (Lakhs)']),
    remaining: numOrNull(r['Remaining Balance (Lakhs)']),
    opening: numOrNull(r['Opening Balance (Lakhs)']),
    committed: numOrNull(r['Committed Amount (Lakhs)']),
    raw: r,
  };
}

/**
 * Rajasthan (rdprwms.rajasthan.gov.in). One row per MLA per scheme per year.
 *
 * The portal publishes "available funds" and "financial sanction" but NOT
 * expenditure. An earlier version of this app mapped sanction -> spent, which
 * overstates spending: sanctioning a work is not paying for it. `spent` is null
 * here and the UI shows "—" rather than inventing a figure.
 */
function adaptRAJ(r) {
  const constituency = (r['constituency'] || '').trim();
  return {
    stateCode: 'RAJ',
    seatKey: `ac:${normKey(constituency)}`,
    house: (r['scheme_name'] || 'MLA-LAD').trim(),
    year: r['financial_year'] || '',
    district: (r['district_filter'] || '').replace(/^--All--$/, '').trim(),
    memberName: (r['mla_name'] || '').trim(),
    constituency,
    allocated: num(r['available_funds_lacs']),
    sanctioned: num(r['financial_sanction_lacs']),
    spent: null,
    remaining: numOrNull(r['remaining_amount_lacs']),
    opening: null,
    committed: null,
    raw: r,
  };
}

/**
 * Odisha (mlalads.odisha.gov.in), via scrape_odisha.py's per-seat summary.
 *
 * The portal publishes what an MLA RECOMMENDED per work and nothing else —
 * no per-member allocation and no expenditure. Both are null here, and the
 * registry labels the one figure it does have as "Recommended" rather than
 * letting it read as sanctioned or spent money.
 */
function adaptODI(r) {
  const constituency = (r['constituency'] || '').trim();
  return {
    stateCode: 'ODI',
    seatKey: `ac:${normKey(constituency)}`,
    house: 'Vidhan Sabha',
    year: r['financial_year'] || '',
    district: (r['district'] || '').trim(),
    memberName: (r['mla_name'] || '').trim(),
    constituency,
    allocated: null,
    sanctioned: num(r['recommended_amount_lakh']),
    spent: null,
    remaining: null,
    opening: null,
    committed: null,
    worksRecommended: num(r['works_recommended']),
    worksCompleted: num(r['works_completed']),
    raw: r,
  };
}

// ── Registry ────────────────────────────────────────────────────────────────

/**
 * `capabilities` drives which sections render for a state. A flag is false when
 * the data genuinely does not exist, so the UI can say so instead of rendering
 * an empty table.
 */
export const STATES = [
  {
    code: 'UP',
    nameEn: 'Uttar Pradesh',
    nameHi: 'उत्तर प्रदेश',
    seats: 403,
    mapCenter: [26.85, 80.9],
    mapZoom: 7,
    fundUrl: 'data/UP_MLA_LAD_Fund_YearWise.csv',
    fundUrlIsLocal: true,
    adapt: adaptUP,
    years: ['2023-24', '2024-25', '2025-26', '2026-27'],
    houses: ['Vidhan Sabha', 'Vidhan Parishad'],
    mynetaKey: 'UP',
    capabilities: {
      funds: true,
      allocation: true,
      spend: true,          // publishes real expenditure
      houses: true,         // has an upper house in the fund data
      roster: true,         // UP_VidhanSabha_18_MLAs.csv
      activeness: true,     // UP NeVA member activeness
      questions: true,      // UP NeVA individual questions
      affidavits: true,     // MyNeta current
      affidavitHistory: true,
      bios: true,
      social: true,
    },
  },
  {
    code: 'RAJ',
    nameEn: 'Rajasthan',
    nameHi: 'राजस्थान',
    seats: 200,
    mapCenter: [26.9, 73.8],
    mapZoom: 7,
    fundUrl: 'data/MLA_LAD_Rajasthan_YearWise.csv',
    fundUrlIsLocal: true,
    adapt: adaptRAJ,
    years: [],              // derived from the data; the portal spans 13 years
    houses: [],
    mynetaKey: 'RAJ',
    capabilities: {
      funds: true,
      allocation: true,
      spend: false,         // portal publishes sanction only, never expenditure
      houses: false,
      roster: false,
      activeness: false,
      questions: false,
      affidavits: true,
      affidavitHistory: true,
      bios: false,
      social: false,
    },
  },
  {
    code: 'ODI',
    nameEn: 'Odisha',
    nameHi: 'ओडिशा',
    seats: 147,
    mapCenter: [20.5, 84.5],
    mapZoom: 7,
    // Summary built by scrape_odisha.py; the 5 MB per-work file stays in the
    // repo rather than being fetched by every visitor.
    fundUrl: 'data/MLA_LAD_Odisha_Summary.csv',
    fundUrlIsLocal: true,
    adapt: adaptODI,
    years: [],
    houses: [],
    mynetaKey: 'ODI',
    labels: { sanctioned: 'Recommended (L)' },
    capabilities: {
      funds: true,
      allocation: false,    // no per-member allocation is published
      spend: false,         // no expenditure is published either
      houses: false,
      roster: false,
      activeness: false,
      questions: false,
      affidavits: false,    // no MyNeta Odisha export scraped yet
      affidavitHistory: false,
      bios: false,
      social: false,
    },
  },
];

export function getState(code) {
  return STATES.find(s => s.code === code) || STATES[0];
}

// ── Index building ──────────────────────────────────────────────────────────

/**
 * Turn raw source rows into a StateData bundle the sections can render without
 * knowing which state they are looking at.
 */
export function buildStateData(stateDef, sourceRows) {
  const rows = (sourceRows || []).map(stateDef.adapt).filter(r => r.year);

  const bySeat = new Map();
  const aliases = new Map();   // normalised name/number -> seatKey
  const districts = new Set();
  const years = new Set();
  const houses = new Set();
  const addAlias = (value, key) => {
    for (const a of [normKey(value), normConst(value)]) {
      if (a && !aliases.has(a)) aliases.set(a, key);
    }
  };
  for (const r of rows) {
    if (!bySeat.has(r.seatKey)) bySeat.set(r.seatKey, []);
    bySeat.get(r.seatKey).push(r);
    addAlias(r.constituency, r.seatKey);
    addAlias(r.memberName, r.seatKey);
    if (r.district) districts.add(r.district);
    if (r.year) years.add(r.year);
    if (r.house) houses.add(r.house);
  }
  for (const list of bySeat.values()) list.sort((a, b) => a.year.localeCompare(b.year));

  return {
    def: stateDef,
    code: stateDef.code,
    capabilities: stateDef.capabilities,
    rows,
    bySeat,
    aliases,
    districts: Array.from(districts).sort(),
    years: Array.from(years).sort(),
    houses: Array.from(houses).sort(),
    totals: totalsFor(rows),
  };
}

/** Aggregate figures for the hero bar and charts. Lakhs in, Lakhs out. */
export function totalsFor(rows) {
  let allocated = 0, sanctioned = 0, spent = 0;
  let spentKnown = false, allocatedKnown = false;
  const seats = new Set();
  for (const r of rows) {
    if (r.allocated !== null) { allocated += r.allocated; allocatedKnown = true; }
    sanctioned += r.sanctioned;
    if (r.spent !== null) { spent += r.spent; spentKnown = true; }
    seats.add(r.seatKey);
  }
  return {
    allocated: allocatedKnown ? allocated : null,
    sanctioned,
    spent: spentKnown ? spent : null,
    members: seats.size,
    records: rows.length,
  };
}

/**
 * Fund rows for one seat. `ref` may be a roster constituency ("13-Purqazi"),
 * a bare AC number, or a plain constituency name, so callers do not have to
 * know how a given state keys its seats.
 */
export function seatRows(stateData, ref) {
  if (!stateData || !ref) return [];
  const acNumber = acKeyFromEnglish(ref) || (/^\d+$/.test(String(ref).trim()) ? String(ref).trim() : null);
  if (acNumber && stateData.bySeat.has(`ac:${acNumber}`)) return stateData.bySeat.get(`ac:${acNumber}`);
  for (const alias of [normKey(ref), normConst(ref)]) {
    const key = alias && stateData.aliases.get(alias);
    if (key) return stateData.bySeat.get(key) || [];
  }
  return [];
}
