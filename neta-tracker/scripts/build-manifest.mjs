// Builds public/data/manifest.json: one row per dataset the portal serves, with
// its source, licence, row count and the date this repository's copy last
// changed. The methodology page renders it, so "where did this number come
// from" is answerable without reading the scrapers.
//
//   node scripts/build-manifest.mjs
//
// Run it after any scrape. A dataset missing from SOURCES still appears, marked
// unknown, so a new file can never slip in undocumented.

import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = join(ROOT, 'public', 'data');

const GOV = 'Government of India / state portal (public record)';
const SOURCES = {
  'UP_MLA_LAD_Fund_YearWise.csv':      ['UP MLA-LAD year-wise funds',        'mlaladsup.in', GOV],
  'MLA_LAD_Rajasthan_YearWise.csv':    ['Rajasthan MLA-LAD year-wise funds', 'rdprwms.rajasthan.gov.in', GOV],
  'MLA_LAD_Odisha_Summary.csv':        ['Odisha MLALADS per-seat summary',   'mlalads.odisha.gov.in', GOV],
  'UP_VidhanSabha_18_MLAs.csv':        ['UP Vidhan Sabha roster (18th)',     'upvs.neva.gov.in', GOV],
  'UP_NeVA_Member_Activeness.csv':     ['UP assembly activeness',            'upvs.neva.gov.in', GOV],
  'UP_NeVA_Questions_18.csv':          ['UP assembly questions (18th)',      'upvs.neva.gov.in', GOV],
  'NeVA_AllStates_Members.csv':        ['NeVA members, 19 houses',           'neva.gov.in', GOV],
  'Sansad_LokSabha_18_MPs.csv':        ['Lok Sabha members (18th)',          'sansad.in', GOV],
  'PRS_LokSabha_18_Activeness.csv':    ['Lok Sabha activeness',              'prsindia.org', 'PRS Legislative Research'],
  'MyNeta_AllStates_MLAs.csv':         ['Affidavits: sitting MLAs',          'myneta.info', 'ADR / MyNeta'],
  'MyNeta_UP_2022.csv':                ['Affidavits: UP 2022',               'myneta.info', 'ADR / MyNeta'],
  'MyNeta_UP_2017.csv':                ['Affidavits: UP 2017',               'myneta.info', 'ADR / MyNeta'],
  'MyNeta_Rajasthan_2023.csv':         ['Affidavits: Rajasthan 2023',        'myneta.info', 'ADR / MyNeta'],
  'MyNeta_Rajasthan_2018.csv':         ['Affidavits: Rajasthan 2018',        'myneta.info', 'ADR / MyNeta'],
  'MyNeta_LokSabha_2024.csv':          ['Affidavits: Lok Sabha 2024',        'myneta.info', 'ADR / MyNeta'],
  'MyNeta_LokSabha_2019.csv':          ['Affidavits: Lok Sabha 2019',        'myneta.info', 'ADR / MyNeta'],
  'Wikipedia_Neta_Bios.csv':           ['Biographies',                       'en.wikipedia.org', 'CC BY-SA 4.0'],
  'Neta_Social_Links.csv':             ['Official social accounts',          'Wikidata / official handles', 'CC0 / public'],
};

/** Row count without holding the file in memory twice over. */
async function countRows(path) {
  const text = await readFile(path, 'utf8');
  let n = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  // Header line, and a trailing newline if present.
  return Math.max(0, n - (text.endsWith('\n') ? 0 : -1) - 1);
}

const files = (await readdir(DATA_DIR)).filter(f => f.endsWith('.csv')).sort();
const datasets = [];
for (const file of files) {
  const path = join(DATA_DIR, file);
  const [info, meta] = [SOURCES[file], await stat(path)];
  datasets.push({
    file,
    title: info?.[0] || file.replace(/\.csv$/, ''),
    source: info?.[1] || 'unknown — add it to scripts/build-manifest.mjs',
    licence: info?.[2] || 'unknown',
    rows: await countRows(path),
    bytes: meta.size,
    updated: meta.mtime.toISOString().slice(0, 10),
  });
}

const manifest = {
  generated: new Date().toISOString().slice(0, 10),
  note: '"updated" is when this repository\'s copy of the file last changed, not when the source portal was updated.',
  datasets,
};
await writeFile(join(DATA_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`manifest.json: ${datasets.length} datasets, ${datasets.reduce((s, d) => s + d.rows, 0).toLocaleString()} rows`);
const unknown = datasets.filter(d => d.licence === 'unknown');
if (unknown.length) console.warn('undocumented datasets:', unknown.map(d => d.file).join(', '));
