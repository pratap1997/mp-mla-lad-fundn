// Sanity-check every state in the registry against its source CSV.
//
// Run after adding a state, or after touching an adapter:
//   npm run check:states
//
// It fails loudly on the two mistakes that are easy to make and hard to spot:
// a seat key that collapses many legislators into one bucket, and an adapter
// that quietly changes a state's totals.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Papa from 'papaparse';
import { STATES, buildStateData } from '../state-data.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..', '..');

// Where each state's fund CSV lives on disk (fundUrl points at GitHub raw).
const LOCAL = {
  UP: 'UP_MLA_LAD_Fund_YearWise.csv',
  RAJ: 'Rajasthan_RDPRWMS/MLA_LAD_Rajasthan_YearWise.csv',
  ODI: 'Odisha_MLALAD/MLA_LAD_Odisha_Summary.csv',
};

// Source column holding the figure that maps to `allocated`, or to
// `sanctioned` where the state publishes no allocation at all.
const AMOUNT_COLUMN = {
  UP: ['Allocated Funds (Lakhs)', 'allocated'],
  RAJ: ['available_funds_lacs', 'allocated'],
  ODI: ['recommended_amount_lakh', 'sanctioned'],
};

const read = p => Papa.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''),
  { header: true, skipEmptyLines: true }).data;

let failures = 0;
const fail = msg => { console.error(`  FAIL ${msg}`); failures++; };
const cr = v => `₹${(v / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr`;

for (const def of STATES) {
  const rel = LOCAL[def.code];
  const file = rel && path.join(repo, rel);
  console.log(`\n${def.code} — ${def.nameEn}`);
  if (!file || !fs.existsSync(file)) {
    console.log(`  skipped: no local CSV mapped (add one to LOCAL in ${path.relative(repo, fileURLToPath(import.meta.url))})`);
    continue;
  }

  const raw = read(file);
  const s = buildStateData(def, raw);

  console.log(`  ${s.totals.records} rows · ${s.totals.members} seats · ${s.years.length} years · ${s.districts.length} districts`);
  const allocText = s.totals.allocated === null ? '(not published)' : cr(s.totals.allocated);
  console.log(`  allocated ${allocText} · sanctioned ${cr(s.totals.sanctioned)} · spent ${s.totals.spent === null ? '(not published)' : cr(s.totals.spent)}`);

  if (!s.rows.length) fail('adapter produced no rows — check the year column');
  if (s.totals.members < 2) fail(`only ${s.totals.members} distinct seat(s): the seat key is collapsing legislators together`);
  if (def.seats && s.totals.members < def.seats * 0.5) {
    fail(`${s.totals.members} seats for a ${def.seats}-seat house — the seat key is probably losing rows`);
  }
  if (def.capabilities.spend && s.totals.spent === null) fail('capabilities.spend is true but no row carries expenditure');
  if (!def.capabilities.spend && s.totals.spent !== null) fail('capabilities.spend is false but rows carry expenditure');
  if (def.capabilities.allocation === false && s.totals.allocated !== null) {
    fail('capabilities.allocation is false but rows carry an allocation');
  }
  if (def.capabilities.allocation !== false && s.totals.allocated === null) {
    fail('capabilities.allocation is true but no row carries an allocation');
  }

  // Totals must survive adaptation untouched.
  const n = v => { const x = parseFloat(v); return Number.isNaN(x) ? 0 : x; };
  const [sourceCol, target] = AMOUNT_COLUMN[def.code] || [];
  if (sourceCol) {
    const direct = raw.reduce((t, r) => t + n(r[sourceCol]), 0);
    const adapted = s.totals[target];
    if (Math.abs(direct - adapted) > 0.01) {
      fail(`${target} drifted during adaptation: source ${direct} vs adapted ${adapted}`);
    }
  }
}

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll state checks passed.');
process.exit(failures ? 1 : 0);
