import Papa from 'papaparse';
import Chart from 'chart.js/auto';
import L from 'leaflet';
import { TRANSLATIONS } from './i18n.js';
import { normalizeDistrictKey } from './geo.js';
import { initRagChatbot } from './rag-chatbot.js';
import { ISSUE_TOPICS } from './topics.js';
import { acKeyFromEnglish } from './lad-join.js';
import { STATES, getState, buildStateData, seatRows, totalsFor } from './state-data.js';
import { normConst, normKey } from './norm.js';
import { initRouter, navigate, parseHash, slugify, LS_SLUG } from './router.js';

let lang = localStorage.getItem('nt_lang') || 'en';
// Fund data is held per state as a StateData bundle (see state-data.js).
// Sections read the ACTIVE bundle, never a state-specific array, so adding a
// state is a registry entry plus a CSV — not a change to any section.
let stateBundles = new Map();   // code -> StateData (fund data only)
// Every state the portal knows anything about, keyed by English name. A state
// qualifies on fund data, MyNeta affidavits or NeVA activeness — most have no
// fund portal at all (see STATE_PORTAL_SURVEY.md), and saying so beats
// leaving them out.
let stateIndex = new Map();     // nameEn -> { nameEn, bundle, myneta[], neva[] }
let activeStateName = localStorage.getItem('nt_state_name') || 'Uttar Pradesh';
let mynetaAllStates = [];
let nevaAllStates = [];
let filtered = [];
let sortKey = null;
let sortDir = 'desc';
let page = 1;
const PAGE_SIZE = 50;

let pieUtilChart = null;
let pieHouseChart = null;
let yearChart = null;
let districtChart = null;
let geoCache = { states: null, up: null, raj: null, mp: null, indiaLs: null, indiaAc: null };
let indiaMap = null;
let indiaLayerGroup = null;
let indiaHighlightLayer = null;
let indiaMapMode = 'LS';
const INDIA_VIEW = [[6.8, 68.2], [36.8, 97.4]];
let indiaMapTouched = false;
let mynetaData = { UP: [], RAJ: [], LS: [] };
let mynetaHist = { UP: [], RAJ: [], LS: [] };
let upVidhanData = [];
let nevaActiveness = [];
let sansadLsData = [];
let prsLsData = [];
let wikiBiosData = [];
let socialLinksData = [];
let nevaQuestions = null;
let nevaQuestionsPromise = null;
let activeProfileScope = 'STATE';   // 'STATE' = the selected state, 'LS' = Lok Sabha
let modalQChart = null;
let modalFundChart = null;
let nevaYearChart = null;
let nevaTypeChart = null;
let nevaTopChart = null;

// ── Helpers ─────────────────────────────────────────────────
function fmt(v) {
  const n = parseFloat(v);
  return Number.isNaN(n) ? '—' : n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

function num(v) {
  const n = parseFloat(v);
  return Number.isNaN(n) ? 0 : n;
}

function mlaSplit(raw) {
  const m = raw?.match(/^\d+\s+(.+)$/);
  return m ? m[1] : (raw || '');
}

/**
 * Fund rows for one seat, joined on AC number (see lad-join.js).
 * `acName` is any roster value carrying the "13-" prefix; returns [] when the
 * seat has no number (MLCs, Rajasthan, Lok Sabha) rather than guessing.
 */
function ladRowsForAc(acName, stateCode = 'UP') {
  return seatRows(stateBundles.get(stateCode), acName);
}

/** Everything known about the selected state. */
function activeEntry() {
  return stateIndex.get(activeStateName) || null;
}

/** Fund bundle for the selected state, or null when it publishes none. */
function activeState() {
  return activeEntry()?.bundle || null;
}

function buildStateIndex() {
  const idx = new Map();
  const ensure = name => {
    const key = (name || '').trim();
    if (!key) return null;
    if (!idx.has(key)) idx.set(key, { nameEn: key, bundle: null, myneta: [], neva: [] });
    return idx.get(key);
  };
  for (const b of stateBundles.values()) {
    const e = ensure(b.def.nameEn);
    if (e) e.bundle = b;
  }
  for (const r of mynetaAllStates) ensure(r['State'])?.myneta.push(r);
  for (const r of nevaAllStates) ensure(r['state'])?.neva.push(r);
  return idx;
}

/** Fund rows for the active state, or [] before load finishes. */
function activeRows() {
  return activeState()?.rows || [];
}

function utilColor(pct) {
  if (pct >= 80) return '#059669';
  if (pct >= 50) return '#d97706';
  return '#dc2626';
}

async function fetchCSV(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const parsed = Papa.parse(text, { header: true, skipEmptyLines: true });
    return parsed.data || [];
  } catch (err) {
    console.warn('Failed to fetch CSV:', url, err);
    return [];
  }
}

// ── Language Toggle (English-first + Hindi) ─────────────────
function applyLanguage(nextLang) {
  lang = nextLang === 'hi' ? 'hi' : 'en';
  localStorage.setItem('nt_lang', lang);
  document.documentElement.lang = lang;
  const dict = TRANSLATIONS[lang];

  document.querySelectorAll('[data-i18n]').forEach(el => {
    const k = el.getAttribute('data-i18n');
    if (dict[k]) el.textContent = dict[k];
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    const k = el.getAttribute('data-i18n-placeholder');
    if (dict[k]) el.setAttribute('placeholder', dict[k]);
  });

  const lbl = document.getElementById('lang-label');
  if (lbl) lbl.textContent = lang === 'en' ? 'हिंदी' : 'English';
}

// ── Filters & Table ─────────────────────────────────────────
/**
 * Rebuild the district / year / house selects from whichever state is active.
 * A select whose state has nothing to offer is hidden rather than left showing
 * a lone "All ..." option that does nothing.
 */
function populateStateFilters(stateData) {
  const fill = (id, values, allLabel) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    sel.innerHTML = `<option value="">${allLabel}</option>` +
      values.map(v => `<option value="${v.replace(/"/g, '&quot;')}">${v}</option>`).join('');
    sel.hidden = values.length < 2;
    sel.value = '';
  };
  fill('district-filter', stateData?.districts || [], 'All Districts');
  fill('year-filter', stateData?.years || [], 'All Years');
  fill('house-filter', stateData?.capabilities?.houses ? (stateData.houses || []) : [], 'Both Houses');
}

function applyFilters() {
  const q = (document.getElementById('mla-search')?.value || '').toLowerCase();
  const year = document.getElementById('year-filter')?.value || '';
  const house = document.getElementById('house-filter')?.value || '';
  const distFilter = document.getElementById('district-filter')?.value || '';

  filtered = activeRows().filter(row => {
    const haystack = `${row.memberName} ${row.constituency} ${row.district}`.toLowerCase();
    if (q && !haystack.includes(q)) return false;
    if (year && !row.year.includes(year)) return false;
    if (house && !row.house.includes(house)) return false;
    if (distFilter && row.district !== distFilter) return false;
    return true;
  });

  page = 1;
  renderTable();
  updateRankings();
}

/** Sort by the active column. Rows with no value always sink to the bottom,
 *  in both directions, so "—" never reads as the smallest number. */
function sortRows(rows) {
  if (!sortKey) return rows;
  const dir = sortDir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = a[sortKey];
    const y = b[sortKey];
    const xMissing = x === null || x === undefined || x === '';
    const yMissing = y === null || y === undefined || y === '';
    if (xMissing && yMissing) return 0;
    if (xMissing) return 1;
    if (yMissing) return -1;
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * dir;
    return String(x).localeCompare(String(y), undefined, { numeric: true }) * dir;
  });
}

function setupSorting() {
  document.querySelectorAll('#mla-table thead th[data-sort]').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.getAttribute('data-sort');
      if (sortKey === key) sortDir = sortDir === 'asc' ? 'desc' : 'asc';
      else { sortKey = key; sortDir = key === 'memberName' || key === 'year' || key === 'district' ? 'asc' : 'desc'; }
      page = 1;
      renderTable();
    });
    th.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); th.click(); }
    });
  });
}

function renderTable() {
  const tbody = document.getElementById('mla-tbody');
  const meta = document.getElementById('table-meta');
  if (!tbody) return;

  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="loading-row">No matching records found.</td></tr>';
    if (meta) meta.textContent = '';
    renderPagination();
    return;
  }

  const start = (page - 1) * PAGE_SIZE;
  const slice = sortRows(filtered).slice(start, start + PAGE_SIZE);

  const state = activeState();
  const canSpend = state?.capabilities?.spend;
  const naCell = '<span class="cell-na" title="Not published by this portal">—</span>';

  tbody.innerHTML = slice.map((row, idx) => {
    const isVS = row.house.includes('Sabha');
    const allocCell = row.allocated === null ? naCell : `₹${fmt(row.allocated)}`;
    const spentCell = row.spent === null ? naCell : `₹${fmt(row.spent)}`;
    const remCell = row.remaining === null ? naCell : `₹${fmt(row.remaining)}`;

    let utilCell = '<span class="cell-na" title="This portal publishes sanctions only, not expenditure">—</span>';
    if (canSpend && row.spent !== null && row.allocated) {
      const pct = Math.min(100, (row.spent / row.allocated) * 100);
      const color = utilColor(pct);
      utilCell = `<div class="util-bar-wrap">
          <div class="util-bar"><div class="util-bar-fill" style="width:${pct.toFixed(1)}%;background:${color}"></div></div>
          <span class="util-pct" style="color:${color}">${pct.toFixed(0)}%</span>
        </div>`;
    }

    const where = row.constituency || row.district;
    return `<tr data-row-idx="${start + idx}">
      <td data-label="MLA / Constituency">
        <button type="button" class="row-open" data-row-idx="${start + idx}">
          <span class="mla-name">${row.memberName}</span>
          <span class="mla-area">${where}</span>
          <span class="sr-only">— open full profile and fund history</span>
        </button>
      </td>
      <td data-label="House"><span class="house-badge ${isVS ? 'house-badge--vs' : 'house-badge--vp'}">${row.house}</span></td>
      <td data-label="Year">${row.year}</td>
      <td data-label="District">${row.district || '—'}</td>
      <td class="num" data-label="Allocated (L)">${allocCell}</td>
      <td class="num" data-label="Sanctioned (L)">₹${fmt(row.sanctioned)}</td>
      <td class="num" data-label="Spent (L)">${spentCell}</td>
      <td class="num" data-label="Remaining (L)">${remCell}</td>
      <td class="num" data-label="Utilisation">${utilCell}</td>
    </tr>`;
  }).join('');

  document.querySelectorAll('#mla-table thead th[data-sort]').forEach(th => {
    const key = th.getAttribute('data-sort');
    th.setAttribute('aria-sort', sortKey === key ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
    th.classList.toggle('is-sorted', sortKey === key);
    th.dataset.dir = sortKey === key ? sortDir : '';
  });

  const sorted = sortRows(filtered);
  const openByIdx = idx => { const row = sorted[Number(idx)]; if (row) openMlaModal(row); };
  tbody.querySelectorAll('.row-open').forEach(btn => {
    btn.addEventListener('click', e => { e.stopPropagation(); openByIdx(btn.getAttribute('data-row-idx')); });
  });
  // Whole-row click stays as a pointer convenience on top of the real button.
  tbody.querySelectorAll('tr[data-row-idx]').forEach(tr => {
    tr.addEventListener('click', () => openByIdx(tr.getAttribute('data-row-idx')));
  });

  if (meta) {
    const note = meta.dataset.capNote;
    meta.textContent = `Showing ${start + 1}–${Math.min(start + PAGE_SIZE, filtered.length)} of ${filtered.length.toLocaleString()} records (click any row for MLA history)`
      + (note ? ` · ${note}` : '');
  }
  renderPagination();
}

function renderPagination() {
  const existing = document.getElementById('pagination');
  if (existing) existing.remove();
  const totalPages = Math.ceil(filtered.length / PAGE_SIZE);
  if (totalPages <= 1) return;

  const wrap = document.createElement('div');
  wrap.id = 'pagination';
  wrap.className = 'pagination-wrap';

  const addBtn = (label, pg, disabled, active = false) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.disabled = disabled;
    btn.className = `page-btn${active ? ' is-active' : ''}`;
    btn.addEventListener('click', () => {
      page = pg;
      renderTable();
      document.getElementById('mla-data')?.scrollIntoView({ behavior: 'smooth' });
    });
    wrap.appendChild(btn);
  };

  addBtn('Prev', page - 1, page === 1);
  const startP = Math.max(1, page - 2);
  const endP = Math.min(totalPages, startP + 4);
  for (let p = startP; p <= endP; p++) addBtn(String(p), p, false, p === page);
  addBtn('Next', page + 1, page === totalPages);
  document.getElementById('table-meta')?.after(wrap);
}

// ── Wholesome MLA / MP Detail Modal ─────────────────────────
function loadNevaQuestions() {
  if (nevaQuestions) return Promise.resolve(nevaQuestions);
  if (nevaQuestionsPromise) return nevaQuestionsPromise;
  const base = import.meta.env.BASE_URL || '/';
  nevaQuestionsPromise = fetchCSV(`${base}data/UP_NeVA_Questions_18.csv`).then(rows => {
    nevaQuestions = rows;
    return rows;
  });
  return nevaQuestionsPromise;
}

function stripHon(s) {
  return (s || '').replace(/^(श्री|श्रीमती|सुश्री|डॉ\.|कु\.|प्रो\.|चौधरी|ठाकुर|सैय्यद|मोहम्मद|हाजी)\s+/g, '').trim().toLowerCase();
}

function findNevaMatch(rawName, vs, myneta) {
  if (!nevaActiveness.length) return null;
  if (vs && vs.ac_name_hi) {
    const ac = vs.ac_name_hi.trim();
    const hit = nevaActiveness.find(n => (n.constituency_hi || '').trim() === ac);
    if (hit) return hit;
  }
  if (vs && vs.mla_name_en) {
    const en = vs.mla_name_en.toLowerCase().trim();
    const hit = nevaActiveness.find(n => (n.name_en || '').toLowerCase().trim() === en);
    if (hit) return hit;
  }
  if (myneta && myneta['Candidate']) {
    const cand = myneta['Candidate'].toLowerCase().trim();
    const hit = nevaActiveness.find(n => (n.name_en || '').toLowerCase().trim() === cand);
    if (hit) return hit;
  }
  const clean = (rawName || '').toLowerCase();
  return nevaActiveness.find(n => {
    const ac = (n.constituency_hi || '').trim().toLowerCase();
    const nm = stripHon(n.name_hi);
    return (ac && clean.includes(ac)) || (nm && clean.includes(nm));
  }) || null;
}

function fmtCompact(v) {
  const n = Number(v);
  if (!n || Number.isNaN(n)) return '';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(n);
}

function renderWholesomeModal({ titleText, vs, myneta, mynetaPrev, neva, sansad, prs, wiki, social, ladRows, fallbackDistrict, fallbackHouse }) {
  const title = document.getElementById('member-title');
  const body = document.getElementById('member-body');
  if (!title || !body) return;

  const displayName = neva?.name_en
    ? `${neva.name_en} (${neva.name_hi || vs?.mla_name_hi || ''})`
    : (vs ? `${vs.mla_name_en} (${vs.mla_name_hi})` : (sansad?.name || myneta?.['Candidate'] || prs?.['MP Name'] || titleText));
  title.textContent = displayName;

  const district = fallbackDistrict || vs?.district_en || sansad?.state || prs?.['State'] || '—';
  const party = vs?.party_short || vs?.party_en || neva?.party_hi || sansad?.party_short || sansad?.party_full || myneta?.['Party'] || prs?.['Party'] || '—';
  const constituency = vs ? `${vs.ac_name_en} (${vs.ac_name_hi})` : (sansad?.constituency || myneta?.['Constituency'] || neva?.constituency_hi || prs?.['Constituency'] || '—');
  const searchQuery = encodeURIComponent(`${neva?.name_en || vs?.mla_name_en || sansad?.name || myneta?.['Candidate'] || titleText} ${constituency} MLA MP`);
  const photoUrl = neva?.photo_url || sansad?.photo_url || '';

  const totAlloc = (ladRows || []).reduce((s, r) => s + r.allocated, 0);
  const totSpent = (ladRows || []).reduce((s, r) => s + (r.spent || 0), 0);
  const spendKnown = (ladRows || []).some(r => r.spent !== null);
  const utilPct = (spendKnown && totAlloc > 0) ? `${((totSpent / totAlloc) * 100).toFixed(1)}%` : '—';
  const qTotal = neva ? Number(neva.q_total_18 || 0) : null;
  const nTotal = neva ? Number(neva.notices_18 || 0) : null;
  const cases = myneta ? Number(myneta['Criminal Cases'] || 0) : null;
  const socialUrl = (val, baseUrl) => {
    if (!val) return '';
    const v = val.trim();
    if (!v || v.toLowerCase() === 'nil' || v.toLowerCase() === 'na') return '';
    return /^https?:\/\//i.test(v) ? v : `${baseUrl}${v.replace(/^@/, '')}`;
  };
  const twUrl = social?.twitter || '';
  const fbUrl = social?.facebook || '';
  const igUrl = social?.instagram || '';
  const webUrl = social?.website || '';
  const twCnt = fmtCompact(social?.twitter_followers);
  const fbCnt = fmtCompact(social?.facebook_followers);
  const igCnt = fmtCompact(social?.instagram_followers);

  let yearData = {};
  if (neva?.q_by_year_json) {
    try { yearData = JSON.parse(neva.q_by_year_json); } catch {}
  }
  const years = Object.keys(yearData).filter(y => y !== 'Unknown').sort();

  body.innerHTML = `
    <div class="profile-hero">
      ${photoUrl ? `<img src="${photoUrl}" alt="${displayName}" class="profile-photo" loading="lazy" />` : ''}
      <div class="profile-meta">
        <div class="profile-meta-row">
          <span class="profile-const">${constituency}</span>
          <span class="profile-party-badge">${party}</span>
        </div>
        <div class="profile-meta-sub">${fallbackHouse || (vs ? 'Vidhan Sabha (MLA)' : 'Legislature')} &middot; ${district}</div>
        ${(twUrl || fbUrl || igUrl || webUrl) ? `<div class="profile-links">
          ${twUrl ? `<a href="${twUrl}" target="_blank" rel="noopener noreferrer" class="profile-link-pill">X / Twitter${twCnt ? ` (${twCnt})` : ''} &rarr;</a>` : ''}
          ${fbUrl ? `<a href="${fbUrl}" target="_blank" rel="noopener noreferrer" class="profile-link-pill">Facebook${fbCnt ? ` (${fbCnt})` : ''} &rarr;</a>` : ''}
          ${igUrl ? `<a href="${igUrl}" target="_blank" rel="noopener noreferrer" class="profile-link-pill">Instagram${igCnt ? ` (${igCnt})` : ''} &rarr;</a>` : ''}
          ${webUrl ? `<a href="${webUrl}" target="_blank" rel="noopener noreferrer" class="profile-link-pill">Website &rarr;</a>` : ''}
        </div>` : ''}
      </div>
    </div>

    <div class="modal-snapshot">
      <div class="modal-snap-cell">
        <span class="modal-snap-val">${ladRows?.length ? `₹${fmt(spendKnown ? totSpent : totAlloc)}L` : (sansad?.terms ? `${sansad.terms} Term(s)` : '—')}</span>
        <span class="modal-snap-lbl">${ladRows?.length
          ? (spendKnown ? `LAD Spent (${utilPct})` : 'LAD Allocated')
          : (sansad ? 'Lok Sabha Terms' : 'LAD Fund Data Not Published')}</span>
      </div>
      <div class="modal-snap-cell">
        <span class="modal-snap-val">${neva ? `${qTotal} Q / ${nTotal} N` : (prs ? `${prs['Questions Asked'] || 0} Q / ${prs['Debates'] || 0} D` : '—')}</span>
        <span class="modal-snap-lbl">${neva ? 'Questions / Notices' : (prs ? `Questions / Debates (${prs['Attendance %'] || '—'}% Att.)` : 'Questions / Notices')}</span>
      </div>
      <div class="modal-snap-cell">
        <span class="modal-snap-val">${myneta?.['Assets Display'] || '—'}</span>
        <span class="modal-snap-lbl">Declared Assets</span>
      </div>
      <div class="modal-snap-cell">
        <span class="modal-snap-val" style="color:${cases !== null ? (cases > 0 ? 'var(--color-danger)' : 'var(--color-success)') : 'var(--color-text)'}">${cases !== null ? cases : '—'}</span>
        <span class="modal-snap-lbl">Criminal Cases</span>
      </div>
    </div>

    <div class="modal-tabs" role="tablist">
      <button type="button" class="modal-tab is-active" data-mtab="funds" role="tab" aria-selected="true">Funds &amp; Overview</button>
      <button type="button" class="modal-tab" data-mtab="activeness" role="tab" aria-selected="false">Activeness${neva ? ` (${qTotal}Q + ${nTotal}N)` : (prs ? ` (${prs['Questions Asked'] || 0}Q + ${prs['Debates'] || 0}D)` : '')}</button>
      <button type="button" class="modal-tab" data-mtab="bio" role="tab" aria-selected="false">Bio &amp; Affidavit</button>
      <button type="button" class="modal-tab" data-mtab="history" role="tab" aria-selected="false">History</button>
    </div>

    <div class="modal-pane" data-mpane="funds">
      ${ladRows?.length ? `
        <div class="modal-chart-wrap" style="margin-bottom:.75rem"><canvas id="modal-fund-chart" aria-label="Year-wise LAD fund allocation vs expenditure"></canvas></div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>Year</th><th class="num">Allocated (L)</th><th class="num">Sanctioned (L)</th><th class="num">Spent (L)</th><th class="num">Remaining (L)</th></tr>
            </thead>
            <tbody>
              ${ladRows.map(h => `<tr>
                <td data-label="Year">${h.year}</td>
                <td class="num" data-label="Allocated (L)">₹${fmt(h.allocated)}</td>
                <td class="num" data-label="Sanctioned (L)">₹${fmt(h.sanctioned)}</td>
                <td class="num" data-label="Spent (L)">${h.spent === null ? '<span class="cell-na">—</span>' : `₹${fmt(h.spent)}`}</td>
                <td class="num" data-label="Remaining (L)">${h.remaining === null ? '<span class="cell-na">—</span>' : `₹${fmt(h.remaining)}`}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      ` : '<div style="color:var(--color-text-muted);padding:.75rem 0">No MLA-LAD fund record is published for this seat in the datasets loaded here.</div>'}
    </div>

    <div class="modal-pane" data-mpane="activeness" hidden>
      ${neva ? `
        <p class="modal-section-label">Assembly Activeness: 18th UP Vidhan Sabha</p>
        <div class="kpi-chips" style="margin-bottom:.75rem">
          <div class="kpi-chip"><div class="kpi-chip-val">${neva.q_total_18}</div><div class="kpi-chip-lbl">Total Questions</div></div>
          <div class="kpi-chip"><div class="kpi-chip-val">${neva.q_starred_18}</div><div class="kpi-chip-lbl">Starred (तारांकित)</div></div>
          <div class="kpi-chip"><div class="kpi-chip-val">${neva.q_unstarred_18}</div><div class="kpi-chip-lbl">Unstarred (अतारांकित)</div></div>
          <div class="kpi-chip"><div class="kpi-chip-val">${neva.q_short_18 || 0}</div><div class="kpi-chip-lbl">Short Notice</div></div>
          <div class="kpi-chip"><div class="kpi-chip-val">${neva.notices_18}</div><div class="kpi-chip-lbl">Notices Raised</div></div>
          <div class="kpi-chip"><div class="kpi-chip-val">${neva.committees_18}</div><div class="kpi-chip-lbl">Committees</div></div>
        </div>
        ${years.length ? `<div class="modal-chart-wrap" style="margin-bottom:.75rem"><canvas id="modal-q-chart" aria-label="Questions asked by year"></canvas></div>` : ''}
        <div id="modal-q-list"><span class="spinner"></span> Loading asked questions…</div>
      ` : (prs ? `
        <p class="modal-section-label">Parliamentary Activeness: 18th Lok Sabha</p>
        <div class="kpi-chips">
          <div class="kpi-chip"><div class="kpi-chip-val">${prs['Attendance %'] ? `${prs['Attendance %']}%` : '—'}</div><div class="kpi-chip-lbl">Attendance</div></div>
          <div class="kpi-chip"><div class="kpi-chip-val">${prs['Questions Asked'] || 0}</div><div class="kpi-chip-lbl">Questions Asked</div></div>
          <div class="kpi-chip"><div class="kpi-chip-val">${prs['Debates'] || 0}</div><div class="kpi-chip-lbl">Debates</div></div>
          <div class="kpi-chip"><div class="kpi-chip-val">${prs['Private Member Bills'] || 0}</div><div class="kpi-chip-lbl">Private Member Bills</div></div>
          ${sansad?.terms ? `<div class="kpi-chip"><div class="kpi-chip-val">${sansad.terms}</div><div class="kpi-chip-lbl">LS Terms</div></div>` : ''}
        </div>
      ` : '<div style="color:var(--color-text-muted);padding:.75rem 0">Activeness data is available for 18th UP Vidhan Sabha MLAs and 18th Lok Sabha MPs.</div>')}
    </div>

    <div class="modal-pane" data-mpane="bio" hidden>
      <p class="modal-section-label">Personal Background &amp; Affidavit</p>
      <div class="kv-grid">
        <div class="kv-item"><span class="kv-lbl">Father / Husband</span><span class="kv-val">${neva?.father_name || sansad?.father_name || '—'}</span></div>
        <div class="kv-item"><span class="kv-lbl">Date of Birth</span><span class="kv-val">${neva?.dob || vs?.dob || sansad?.dob || '—'}</span></div>
        <div class="kv-item"><span class="kv-lbl">Birthplace</span><span class="kv-val">${neva?.birthplace || sansad?.birthplace || '—'}</span></div>
        <div class="kv-item"><span class="kv-lbl">Category</span><span class="kv-val">${neva?.caste_category || sansad?.category || '—'}</span></div>
        <div class="kv-item"><span class="kv-lbl">Education</span><span class="kv-val">${myneta?.['Education'] || neva?.education || sansad?.education || '—'}</span></div>
        ${sansad?.profession ? `<div class="kv-item"><span class="kv-lbl">Profession</span><span class="kv-val">${sansad.profession}</span></div>` : ''}
        <div class="kv-item"><span class="kv-lbl">Phone</span><span class="kv-val">${neva?.phone || vs?.phone || sansad?.phone || '—'}</span></div>
        <div class="kv-item"><span class="kv-lbl">Email</span><span class="kv-val">${neva?.email || vs?.email || sansad?.email || '—'}</span></div>
        <div class="kv-item"><span class="kv-lbl">Declared Assets</span><span class="kv-val">${myneta?.['Assets Display'] || '—'}</span></div>
        <div class="kv-item"><span class="kv-lbl">Liabilities</span><span class="kv-val">${myneta?.['Liabilities Display'] || '—'}</span></div>
        <div class="kv-item"><span class="kv-lbl">Criminal Cases</span><span class="kv-val">${cases !== null ? cases : '—'}</span></div>
        ${(neva?.interests || sansad?.interests) ? `<div class="kv-item kv-item--wide"><span class="kv-lbl">Interests &amp; Public Focus</span><span class="kv-val">${neva?.interests || sansad?.interests}</span></div>` : ''}
        ${wiki?.wiki_summary ? `<div class="kv-item kv-item--wide"><span class="kv-lbl">Biography Summary</span><span class="kv-val" style="font-weight:400;line-height:1.55">${wiki.wiki_summary}</span></div>` : ''}
        ${wiki?.wiki_key_years ? `<div class="kv-item"><span class="kv-lbl">Key Career Years</span><span class="kv-val">${wiki.wiki_key_years}</span></div>` : ''}
        ${wiki?.wiki_keywords ? `<div class="kv-item"><span class="kv-lbl">Key Topics</span><span class="kv-val">${wiki.wiki_keywords}</span></div>` : ''}
      </div>
    </div>

    <div class="modal-pane" data-mpane="history" hidden>
      <p class="modal-section-label">Electoral &amp; Legislative History</p>
      ${(() => {
        const prevAssets = mynetaPrev ? num(mynetaPrev['Assets (INR)']) : 0;
        const currAssets = myneta ? num(myneta['Assets (INR)']) : 0;
        const growthPct = (prevAssets > 0 && currAssets > 0) ? (((currAssets - prevAssets) / prevAssets) * 100).toFixed(0) : null;
        const switchedParty = mynetaPrev && myneta && (mynetaPrev['Party'] || '').toLowerCase() !== (myneta['Party'] || '').toLowerCase();
        return `
          <div class="kpi-chips" style="margin-bottom:.75rem">
            ${sansad?.terms ? `<div class="kpi-chip"><div class="kpi-chip-val">${sansad.terms}</div><div class="kpi-chip-lbl">Lok Sabha Terms</div></div>` : ''}
            ${neva?.q_total_17 !== undefined && neva?.q_total_17 !== '' ? `<div class="kpi-chip"><div class="kpi-chip-val">${neva.q_total_17} &rarr; ${neva.q_total_18}</div><div class="kpi-chip-lbl">17th vs 18th Questions</div></div>` : ''}
            ${growthPct !== null ? `<div class="kpi-chip"><div class="kpi-chip-val">${Number(growthPct) >= 0 ? `+${growthPct}%` : `${growthPct}%`}</div><div class="kpi-chip-lbl">5-Year Asset Change</div></div>` : ''}
            ${wiki?.wiki_key_years ? `<div class="kpi-chip"><div class="kpi-chip-val" style="font-size:.9rem">${wiki.wiki_key_years}</div><div class="kpi-chip-lbl">Key Career Years</div></div>` : ''}
          </div>
          ${(mynetaPrev || myneta) ? `
            <div class="table-wrap">
              <table class="data-table">
                <thead><tr><th>Election</th><th>Constituency</th><th>Party</th><th class="num">Assets</th><th class="num">Cases</th></tr></thead>
                <tbody>
                  ${mynetaPrev ? `<tr><td data-label="Election">Previous</td><td data-label="Constituency">${mynetaPrev['Constituency'] || '—'}</td><td data-label="Party">${mynetaPrev['Party'] || '—'}</td><td class="num" data-label="Assets">${mynetaPrev['Assets Display'] || '—'}</td><td class="num" data-label="Cases">${mynetaPrev['Criminal Cases'] ?? '—'}</td></tr>` : ''}
                  ${myneta ? `<tr><td data-label="Election">Latest</td><td data-label="Constituency">${myneta['Constituency'] || '—'}</td><td data-label="Party">${myneta['Party'] || '—'} ${switchedParty ? '<span class="hist-badge">Party Switched</span>' : ''}</td><td class="num" data-label="Assets">${myneta['Assets Display'] || '—'} ${growthPct !== null ? `<span class="hist-badge hist-badge--up">${Number(growthPct) >= 0 ? `+${growthPct}%` : `${growthPct}%`}</span>` : ''}</td><td class="num" data-label="Cases">${myneta['Criminal Cases'] ?? '—'}</td></tr>` : ''}
                </tbody>
              </table>
            </div>
          ` : '<p style="color:var(--color-text-muted)">No prior election affidavit record matched for this representative.</p>'}
        `;
      })()}
    </div>
  `;
  // Visibility belongs to the router: this function only fills the page.

  // Tab switching
  body.querySelectorAll('.modal-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.getAttribute('data-mtab');
      body.querySelectorAll('.modal-tab').forEach(b => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });
      body.querySelectorAll('.modal-pane').forEach(p => {
        p.hidden = p.getAttribute('data-mpane') !== target;
      });
    });
  });

  // Fund Chart
  modalFundChart?.destroy();
  const fCanvas = document.getElementById('modal-fund-chart');
  if (fCanvas && ladRows?.length) {
    modalFundChart = new Chart(fCanvas, {
      type: 'bar',
      data: {
        labels: ladRows.map(h => h.year),
        datasets: [
          { label: 'Allocated (L)', data: ladRows.map(h => h.allocated), backgroundColor: '#16428c' },
          spendKnown
            ? { label: 'Spent (L)', data: ladRows.map(h => h.spent || 0), backgroundColor: '#047857' }
            : { label: 'Sanctioned (L)', data: ladRows.map(h => h.sanctioned), backgroundColor: '#d97706' },
        ],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } },
    });
  }

  // Questions Chart
  modalQChart?.destroy();
  const qCanvas = document.getElementById('modal-q-chart');
  if (qCanvas && years.length) {
    modalQChart = new Chart(qCanvas, {
      type: 'bar',
      data: {
        labels: years,
        datasets: [{ label: 'Questions Asked', data: years.map(y => yearData[y] || 0), backgroundColor: '#16428c' }],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } },
    });
  }

  if (neva) {
    loadNevaQuestions().then(allQ => {
      const box = document.getElementById('modal-q-list');
      if (!box) return;
      const mine = allQ.filter(q => String(q.member_id) === String(neva.member_id));
      if (!mine.length) {
        box.innerHTML = `<div style="color:var(--color-text-muted);font-size:.82rem">0 questions recorded in 18th Assembly NeVA portal (${neva.notices_18} notices raised).</div>`;
        return;
      }
      box.innerHTML = `
        <div class="q-list-wrap">
          <table class="data-table">
            <thead><tr><th>Date</th><th>Type</th><th>Minister</th><th>Subject</th></tr></thead>
            <tbody>
              ${mine.slice(0, 100).map(q => {
                const cls = q.q_type === 'Starred' ? 'q-badge--starred' : (q.q_type === 'Short Notice' ? 'q-badge--short' : 'q-badge--unstarred');
                return `<tr>
                  <td style="white-space:nowrap" data-label="Date">${q.date || q.year || '—'}</td>
                  <td data-label="Type"><span class="q-badge ${cls}">${q.q_type}</span></td>
                  <td data-label="Minister">${q.minister || '—'}</td>
                  <td data-label="Subject">${q.subject || '—'}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      `;
    });
  }
}

/** Navigate to the member page for a fund row. */
function openMlaModal(row) {
  const stateName = STATES.find(st => st.code === row.stateCode)?.nameEn || activeStateName;
  navigate(seatRoute(slugify(stateName), row.seatKey));
}

/** Fill the member page from a canonical fund row of the active state. */
function renderMemberFromRow(row) {
  const state = activeState();
  const ladRows = state?.bySeat.get(row.seatKey) || [row];
  const caps = state?.capabilities || {};
  const rawName = row.raw?.['MLA Name & Constituency'] || row.memberName;

  // Roster / activeness joins only exist for states that publish them.
  const myneta = caps.affidavits ? findMyNetaMatch(rawName) : null;
  const vs = caps.roster ? findVidhanMatch(rawName, myneta) : null;
  const neva = caps.activeness ? findNevaMatch(rawName, vs, myneta) : null;

  renderWholesomeModal({
    titleText: row.memberName,
    vs,
    myneta,
    neva,
    ladRows,
    fallbackDistrict: row.district,
    fallbackHouse: `${row.house} · ${state?.def.nameEn || ''}`,
  });
}

// ── Member page ─────────────────────────────────────────────
// What used to be a dialog is a routed page: it has an address, so it can be
// shared, bookmarked, indexed and printed. The renderers above are unchanged;
// only who decides to show them has moved.

/** True once the user has navigated inside the app, so Back has somewhere to go. */
let hasInAppHistory = false;

function showView(name) {
  const views = {
    home: document.getElementById('main'),
    member: document.getElementById('member-view'),
    methodology: document.getElementById('methodology-view'),
  };
  for (const [key, el] of Object.entries(views)) {
    if (el) el.hidden = key !== name;
  }
  if (name === 'home') {
    // Charts laid out while the page was hidden measure zero; nudge them.
    window.dispatchEvent(new Event('resize'));
  } else {
    window.scrollTo({ top: 0, behavior: 'auto' });
    document.getElementById(name === 'member' ? 'member-title' : 'method-title')?.focus();
  }
}

/** Keep the tab title and share preview in step with the route. */
function setPageMeta(title, description) {
  document.title = title;
  const set = (selector, attr, value) => {
    const el = document.querySelector(selector);
    if (el) el.setAttribute(attr, value);
  };
  set('meta[name="description"]', 'content', description);
  set('meta[property="og:title"]', 'content', title);
  set('meta[property="og:description"]', 'content', description);
  set('meta[property="og:url"]', 'content', window.location.href);
  set('link[rel="canonical"]', 'href', window.location.href);
}

const HOME_TITLE = 'Neta Tracker: Open MLA & MP LAD Fund Portal';
const HOME_DESC = "Track India's MLAs and MPs: Local Area Development fund spending where it is published, plus affidavits and assembly activeness for every state.";

function stateNameFromSlug(slug) {
  for (const name of stateIndex.keys()) {
    if (slugify(name) === slug) return name;
  }
  return null;
}

/** The route that addresses one member. */
function seatRoute(stateSlug, id) {
  return { name: 'seat', stateSlug, id };
}

/**
 * Fill the member page for a route. Returns false when the address does not
 * resolve, so the router can fall back to home instead of showing a blank page.
 */
function renderMemberRoute(stateSlug, id) {
  if (stateSlug === LS_SLUG) {
    renderMemberProfile(id, 'LS');
    return true;
  }
  // A seat key ("ac:44", "mlc:…") comes from the fund table; anything else is
  // a constituency name from the map, the directory or the assistant.
  if (/^(ac|mlc):/.test(id)) {
    const rows = activeState()?.bySeat.get(id);
    if (!rows?.length) return false;
    renderMemberFromRow(rows[0]);
    return true;
  }
  renderMemberProfile(id, 'STATE');
  return true;
}

function handleRoute(route) {
  if (route.name === 'seat') {
    const isLS = route.stateSlug === LS_SLUG;
    const stateName = isLS ? null : stateNameFromSlug(route.stateSlug);
    if (!isLS && !stateName) { navigate({ name: 'home' }, { replace: true }); return; }
    if (stateName && stateName !== activeStateName) selectState(stateName);
    // Show first, then draw: a Chart.js canvas created inside a hidden element
    // measures zero and renders as a blank strip.
    showView('member');
    if (!renderMemberRoute(route.stateSlug, route.id)) {
      navigate({ name: 'home' }, { replace: true });
      return;
    }
    document.getElementById('member-title')?.focus();
    const who = document.getElementById('member-title')?.textContent || 'Member';
    setPageMeta(`${who} — Neta Tracker`,
      `Fund record, affidavit and assembly activeness for ${who}.`);
    return;
  }

  if (route.name === 'methodology') {
    renderMethodology();
    showView('methodology');
    setPageMeta('Methodology & sources — Neta Tracker',
      'Where every figure on Neta Tracker comes from, what each term means, and what the data cannot tell you.');
    return;
  }

  if (route.name === 'state') {
    const stateName = stateNameFromSlug(route.stateSlug);
    if (stateName && stateName !== activeStateName) selectState(stateName);
  }
  showView('home');
  setPageMeta(HOME_TITLE, HOME_DESC);
}

function goBack() {
  if (hasInAppHistory) window.history.back();
  else navigate({ name: 'home' });
}

function setupMemberPage() {
  document.getElementById('member-back')?.addEventListener('click', goBack);
  document.getElementById('method-back')?.addEventListener('click', goBack);
  document.getElementById('member-print')?.addEventListener('click', () => window.print());

  const shareBtn = document.getElementById('member-share');
  shareBtn?.addEventListener('click', async () => {
    const url = window.location.href;
    const title = document.getElementById('member-title')?.textContent || 'Neta Tracker';
    try {
      if (navigator.share) { await navigator.share({ title, url }); return; }
      await navigator.clipboard.writeText(url);
      const was = shareBtn.textContent;
      shareBtn.textContent = lang === 'hi' ? 'कॉपी हो गया' : 'Link copied';
      setTimeout(() => { shareBtn.textContent = was; }, 1800);
    } catch {
      // A denied clipboard or a cancelled share sheet is not an error worth
      // shouting about; the address bar already holds the link.
    }
  });

  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const onMember = !document.getElementById('member-view')?.hidden;
    const onMethod = !document.getElementById('methodology-view')?.hidden;
    if (onMember || onMethod) goBack();
  });

  window.addEventListener('hashchange', () => { hasInAppHistory = true; });
}

// ── Export Filtered CSV ─────────────────────────────────────
function exportFilteredCSV() {
  if (!filtered.length) return;
  // Export the untouched source rows so the download still matches the portal.
  const csv = Papa.unparse(filtered.map(r => r.raw));
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `neta-tracker-${activeStateName.toLowerCase().replace(/\s+/g, '-')}-filtered.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ── Rankings ────────────────────────────────────────────────
function updateRankings() {
  const state = activeState();
  const caps = state?.capabilities || {};
  const canSpend = !!caps.spend;
  const hasAlloc = caps.allocation !== false;
  const grid = document.getElementById('ranking-grid');

  // Grouped by seat, not by name: two MLAs can share a name (see lad-join.js).
  const bySeat = new Map();
  filtered.forEach(row => {
    if (!bySeat.has(row.seatKey)) {
      bySeat.set(row.seatKey, { name: row.memberName, ref: row.constituency || row.memberName, dist: row.district, spent: 0, alloc: 0, sanc: 0 });
    }
    const m = bySeat.get(row.seatKey);
    m.spent += row.spent || 0;
    m.alloc += row.allocated;
    m.sanc += row.sanctioned;
  });

  // A ratio needs a denominator the state actually publishes.
  const arr = [...bySeat.values()].filter(m => (hasAlloc ? m.alloc > 0 : m.sanc > 0));
  if (hasAlloc) arr.forEach(m => { m.pct = ((canSpend ? m.spent : m.sanc) / m.alloc) * 100; });

  const metricLabel = canSpend ? 'Expenditure' : (hasAlloc ? 'Amount Sanctioned' : 'Amount Recommended');
  const headTop = document.querySelector('#ranking-grid .rank-card-header--green');
  const headLow = document.querySelector('#ranking-grid .rank-card-header--red');
  if (headTop) headTop.textContent = `Top 10: Highest ${metricLabel}`;
  if (headLow) {
    headLow.textContent = hasAlloc
      ? (canSpend ? 'Bottom 10: Lowest Utilisation' : 'Bottom 10: Lowest Sanction Rate')
      : `Bottom 10: Lowest ${metricLabel}`;
  }
  if (grid) grid.dataset.metric = canSpend ? 'spend' : 'sanction';

  const metric = m => (canSpend ? m.spent : m.sanc);
  const topSpenders = [...arr].sort((a, b) => metric(b) - metric(a)).slice(0, 10);
  const lowUtil = hasAlloc
    ? [...arr].sort((a, b) => a.pct - b.pct).slice(0, 10)
    : [...arr].sort((a, b) => metric(a) - metric(b)).slice(0, 10);

  const renderList = (elId, items, valFn, cls) => {
    const el = document.getElementById(elId);
    if (!el) return;
    el.innerHTML = items.map((m, i) => `
      <button type="button" class="rank-item" data-seat-ref="${String(m.ref).replace(/"/g, '&quot;')}">
        <span class="rank-num">${i + 1}</span>
        <span class="rank-info">
          <span class="rank-name">${m.name}</span>
          <span class="rank-sub">${m.dist}</span>
        </span>
        <span class="rank-val ${cls}">${valFn(m)}</span>
      </button>`).join('');
    el.querySelectorAll('.rank-item[data-seat-ref]').forEach(item => {
      item.addEventListener('click', () => {
        const rows = seatRows(activeState(), item.getAttribute('data-seat-ref'));
        if (rows.length) openMlaModal(rows[0]);
      });
    });
  };

  renderList('top-spenders', topSpenders, m => `₹${fmt(metric(m))}L`, 'rank-val--green');
  renderList('low-spenders', lowUtil,
    hasAlloc ? (m => `${m.pct.toFixed(1)}%`) : (m => `₹${fmt(metric(m))}L`), 'rank-val--red');
}

// ── Chart.js (Pie + House Doughnut + Year Bar + District Bar) ─
/** Show or hide a chart panel, with a reason when there is nothing to plot. */
function setPanelAvailability(canvasId, available, reason) {
  const panel = document.getElementById(canvasId)?.closest('.chart-panel');
  if (!panel) return;
  panel.hidden = !available;
  let note = panel.querySelector('.chart-na');
  if (!available && reason) {
    if (!note) {
      note = document.createElement('p');
      note.className = 'chart-na';
      panel.appendChild(note);
    }
    note.textContent = reason;
    panel.hidden = false;
    const wrap = panel.querySelector('.chart-canvas-wrap');
    if (wrap) wrap.hidden = true;
  } else if (available) {
    note?.remove();
    const wrap = panel.querySelector('.chart-canvas-wrap');
    if (wrap) wrap.hidden = false;
  }
}

function renderCharts(stateData) {
  const rows = stateData?.rows || [];
  if (!rows.length) return;
  const caps = stateData.capabilities;
  const stateName = stateData.def.nameEn;

  const hasAlloc = caps.allocation !== false;
  const totalSpent = rows.reduce((s, r) => s + (r.spent || 0), 0) / 100;
  const totalRem = rows.reduce((s, r) => s + Math.max(0, r.remaining || 0), 0) / 100;

  pieUtilChart?.destroy();
  setPanelAvailability('pie-util-chart', caps.spend,
    `${stateName}'s portal publishes sanctioned amounts but not expenditure, so utilisation cannot be shown.`);
  const pieEl = caps.spend ? document.getElementById('pie-util-chart') : null;
  if (pieEl) {
    pieUtilChart = new Chart(pieEl, {
      type: 'pie',
      data: {
        labels: ['Expenditure (Cr)', 'Remaining Balance (Cr)'],
        datasets: [{ data: [totalSpent.toFixed(1), totalRem.toFixed(1)], backgroundColor: ['#059669', '#e2e8f0'] }],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } },
    });
  }

  const vsAlloc = rows.filter(r => r.house.includes('Sabha')).reduce((s, r) => s + r.allocated, 0) / 100;
  const vpAlloc = rows.filter(r => r.house.includes('Parishad')).reduce((s, r) => s + r.allocated, 0) / 100;

  pieHouseChart?.destroy();
  setPanelAvailability('pie-house-chart', caps.houses,
    `${stateName} has a single house, so there is no upper-house split to show.`);
  const houseEl = caps.houses ? document.getElementById('pie-house-chart') : null;
  if (houseEl) {
    pieHouseChart = new Chart(houseEl, {
      type: 'doughnut',
      data: {
        labels: ['Vidhan Sabha (MLA)', 'Vidhan Parishad (MLC)'],
        datasets: [{ data: [vsAlloc.toFixed(1), vpAlloc.toFixed(1)], backgroundColor: ['#1a4fa0', '#e8650a'] }],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } },
    });
  }

  // Years come from the data, not a hardcoded list: Rajasthan spans 13 of them.
  const years = stateData.years;
  const allocY = [], sancY = [], spentY = [];
  years.forEach(yr => {
    const sub = rows.filter(r => r.year === yr);
    allocY.push((sub.reduce((s, r) => s + (r.allocated || 0), 0) / 100).toFixed(1));
    sancY.push((sub.reduce((s, r) => s + r.sanctioned, 0) / 100).toFixed(1));
    spentY.push((sub.reduce((s, r) => s + (r.spent || 0), 0) / 100).toFixed(1));
  });

  yearChart?.destroy();
  const yearEl = document.getElementById('year-chart');
  if (yearEl) {
    yearChart = new Chart(yearEl, {
      type: 'bar',
      data: {
        labels: years,
        datasets: [
          ...(hasAlloc ? [{ label: 'Allocated (Cr)', data: allocY, backgroundColor: '#1a4fa0' }] : []),
          { label: stateData.def.labels?.sanctioned?.replace(' (L)', ' (Cr)') || 'Sanctioned (Cr)', data: sancY, backgroundColor: '#d97706' },
          ...(caps.spend ? [{ label: 'Expenditure (Cr)', data: spentY, backgroundColor: '#059669' }] : []),
        ],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } },
    });
  }

  const distMap = {};
  rows.forEach(r => {
    if (!r.district) return;
    distMap[r.district] = (distMap[r.district] || 0) + (caps.spend ? (r.spent || 0) : r.sanctioned) / 100;
  });
  const top10 = Object.entries(distMap).sort((a, b) => b[1] - a[1]).slice(0, 10);

  districtChart?.destroy();
  setPanelAvailability('district-chart', top10.length > 0,
    `${stateName}'s year-wise feed is state-level and carries no district breakdown.`);
  const distEl = top10.length ? document.getElementById('district-chart') : null;
  if (distEl) {
    districtChart = new Chart(distEl, {
      type: 'bar',
      data: {
        labels: top10.map(d => d[0]),
        datasets: [{ label: caps.spend ? 'Expenditure (Cr)' : 'Sanctioned (Cr)', data: top10.map(d => d[1].toFixed(1)), backgroundColor: '#2563eb' }],
      },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } },
    });
  }
}

// ── GeoJSON Cache Helper ────────────────────────────────────
async function fetchGeo(key, url) {
  if (geoCache[key]) return geoCache[key];
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    geoCache[key] = await res.json();
    return geoCache[key];
  } catch {
    return null;
  }
}

// ── Graphify Relational Tree ────────────────────────────────
function renderGraphifyTree(stateData) {
  const container = document.getElementById('graphify-tree');
  const rows = stateData?.rows || [];
  if (!container || !rows.length) return;
  const caps = stateData.capabilities;
  const outLabel = caps.spend ? 'Spent' : 'Sanctioned';
  const outOf = r => (caps.spend ? (r.spent || 0) : r.sanctioned);

  const byHouse = {};
  rows.forEach(r => {
    const h = r.house || 'Other';
    const d = r.district || 'State-wide';
    if (!byHouse[h]) byHouse[h] = { alloc: 0, spent: 0, districts: {} };
    byHouse[h].alloc += (r.allocated || 0) / 100;
    byHouse[h].spent += outOf(r) / 100;
    if (!byHouse[h].districts[d]) byHouse[h].districts[d] = { alloc: 0, spent: 0, count: 0 };
    byHouse[h].districts[d].alloc += (r.allocated || 0) / 100;
    byHouse[h].districts[d].spent += outOf(r) / 100;
    byHouse[h].districts[d].count += 1;
  });

  container.innerHTML = Object.entries(byHouse).map(([house, hData]) => {
    const topDists = Object.entries(hData.districts).sort((a, b) => b[1].spent - a[1].spent).slice(0, 12);
    return `<details class="graphify-node" open>
      <summary><span>${stateData.def.nameEn} &rarr; ${house}</span><span>Allocated ₹${hData.alloc.toFixed(0)} Cr | ${outLabel} ₹${hData.spent.toFixed(0)} Cr</span></summary>
      <div class="graphify-children">
        ${topDists.map(([dName, dd]) => `
          <div class="graphify-leaf">
            <span>${dName} (${dd.count} records)</span>
            <span>Allocated ₹${dd.alloc.toFixed(1)} Cr &bull; ${outLabel} ₹${dd.spent.toFixed(1)} Cr</span>
          </div>`).join('')}
      </div>
    </details>`;
  }).join('');
}

// ── State switcher ──────────────────────────────────────────
/**
 * Build one button per loaded state. Sections below read the active bundle, so
 * a new state appears here automatically once it is in the STATES registry.
 */
function buildStateSwitcher() {
  const host = document.getElementById('state-switcher');
  if (!host) return;

  // States with fund data first — they have the most to show — then the rest
  // alphabetically.
  const entries = [...stateIndex.values()].sort((a, b) => {
    if (!!a.bundle !== !!b.bundle) return a.bundle ? -1 : 1;
    return a.nameEn.localeCompare(b.nameEn);
  });

  host.innerHTML = entries.map(e => {
    const bits = [];
    if (e.bundle) bits.push(`funds &middot; ${e.bundle.years.length} yr`);
    if (e.myneta.length) bits.push(`${e.myneta.length} MLAs`);
    if (e.neva.length) bits.push('activeness');
    return `
    <button type="button" class="state-btn${e.bundle ? ' state-btn--funds' : ''}"
            data-state="${e.nameEn.replace(/"/g, '&quot;')}" role="tab" aria-selected="false">
      <span class="state-btn-name">${e.nameEn}</span>
      <span class="state-btn-sub">${bits.join(' &middot; ') || 'no data yet'}</span>
    </button>`;
  }).join('');

  host.querySelectorAll('.state-btn').forEach(btn => {
    btn.addEventListener('click', () => selectState(btn.getAttribute('data-state')));
  });
}

/** Switch the whole page to a state and re-render every state-driven section. */
function selectState(name) {
  const entry = stateIndex.get(name);
  if (!entry) return;
  activeStateName = name;
  localStorage.setItem('nt_state_name', name);
  const state = entry.bundle;

  document.querySelectorAll('#state-switcher .state-btn').forEach(b => {
    const on = b.getAttribute('data-state') === name;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-selected', String(on));
  });

  document.querySelectorAll('[data-state-name]').forEach(el => { el.textContent = entry.nameEn; });
  applySectionCapabilities(entry);

  if (state) {
    applyColumnLabels(state);
    renderHeroStats(state);
    populateStateFilters(state);
    const search = document.getElementById('mla-search');
    if (search) search.value = '';
    page = 1;
    filtered = [...state.rows];
    renderTable();
    updateRankings();
    renderCharts(state);
    renderGraphifyTree(state);
    if (indiaMap && state.def.mapCenter) indiaMap.setView(state.def.mapCenter, state.def.mapZoom || 7);
  } else {
    // No fund bundle: clear the table rather than leaving the initial
    // "Loading fund data…" placeholder sitting there looking like a hang.
    filtered = [];
    page = 1;
    const tbody = document.getElementById('mla-tbody');
    if (tbody) tbody.innerHTML = '';
    const meta = document.getElementById('table-meta');
    if (meta) { meta.textContent = ''; meta.dataset.capNote = ''; }
    document.getElementById('pagination')?.remove();
    ['top-spenders', 'low-spenders'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = '';
    });
    populateStateFilters(null);
    renderHeroStatsFromProfiles(entry);
  }

  populateProfileDropdown();
  renderProfiles();
  renderActivenessSection();
}

/**
 * States do not all publish the same figure. Odisha publishes what an MLA
 * recommended, never an allocation or an expenditure, so its column says
 * "Recommended" rather than borrowing a word the source never used.
 */
function applyColumnLabels(state) {
  const labels = state.def.labels || {};
  document.querySelectorAll('#mla-table thead th[data-sort]').forEach(th => {
    if (!th.dataset.defaultLabel) th.dataset.defaultLabel = th.textContent.trim();
    const key = th.getAttribute('data-sort');
    th.textContent = labels[key] || th.dataset.defaultLabel;
  });
}

/**
 * Hide sections a state has no data for, and say why, rather than showing an
 * empty table that looks like a bug.
 */
function applySectionCapabilities(entry) {
  const state = entry.bundle;
  const caps = state ? state.capabilities : {};
  const toggle = (id, enabled, reason) => {
    const section = document.getElementById(id);
    if (!section) return;
    section.classList.toggle('section--unavailable', !enabled);
    let note = section.querySelector('.section-na');
    if (!enabled) {
      if (!note) {
        note = document.createElement('p');
        note.className = 'section-na';
        section.querySelector('.container')?.appendChild(note);
      }
      note.textContent = reason;
    } else {
      note?.remove();
    }
    section.querySelectorAll('.cap-body').forEach(el => { el.hidden = !enabled; });
    const link = document.querySelector(`.nav-link[href="#${id}"]`);
    if (link) link.hidden = !enabled;
  };

  // The allocation column stays in place but reads "—"; say why once.
  const tableNote = document.getElementById('table-meta');
  if (tableNote) {
    tableNote.dataset.capNote = caps.allocation === false
      ? `${entry.nameEn} publishes the amount each MLA recommended, not a per-member allocation or expenditure.`
      : '';
  }

  // Most states run no MLA-LAD portal at all. Say that plainly instead of
  // leaving the state out of the picker.
  toggle('mla-data', !!state,
    `${entry.nameEn} does not publish MLA-LAD works or fund data online. Profiles and activeness below come from MyNeta and NeVA.`);
  toggle('charts', !!state,
    `Fund charts need fund data, which ${entry.nameEn} does not publish.`);

  toggle('activeness', entry.neva.length > 0,
    `${entry.nameEn}'s assembly is not live on the NeVA platform, so no record of questions is available.`);
  toggle('profiles', entry.myneta.length > 0,
    `No MyNeta affidavit record is loaded for ${entry.nameEn}.`);
}

/** Hero figures for a state that publishes no fund data at all. */
function renderHeroStatsFromProfiles(entry) {
  const set = (id, value, label) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = value;
    const lbl = el.parentElement?.querySelector('.stat-label');
    if (lbl && label) lbl.textContent = label;
  };
  const cases = entry.myneta.filter(m => Number(m['Criminal Cases'] || 0) > 0).length;
  const questions = entry.neva.reduce((t, m) => t + Number(m.q_total || 0), 0);
  set('stat-mlas', String(entry.myneta.length || entry.neva.length), 'MLAs Profiled');
  set('stat-alloc', '—', 'No Fund Portal');
  set('stat-spent', entry.myneta.length ? String(cases) : '—', 'MLAs With Criminal Cases');
  set('stat-unspent', entry.neva.length ? questions.toLocaleString('en-IN') : '—', 'Questions Asked');
  set('stat-util', entry.myneta[0]?.['Election Year'] || '—', 'Election Year');

  const coverage = document.getElementById('hero-coverage');
  if (coverage) {
    coverage.textContent = `${entry.nameEn} publishes no MLA-LAD fund data; affidavits and assembly activeness are shown instead. `;
  }
}

/** Hero figures computed from the active state, never hardcoded. */
function renderHeroStats(state) {
  const t = state.totals;
  const cr = v => `₹${(v / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr`;
  const set = (id, value, label) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = value;
    const lbl = el.parentElement?.querySelector('.stat-label');
    if (lbl && label) lbl.textContent = label;
  };
  const sancLabel = state.def.labels?.sanctioned?.replace(' (L)', '') || 'Sanctioned';
  set('stat-mlas', String(t.members), 'Members Tracked');
  if (t.allocated === null) {
    set('stat-alloc', cr(t.sanctioned), `Total ${sancLabel}`);
    set('stat-spent', '—', 'Expenditure Not Published');
  } else {
    set('stat-alloc', cr(t.allocated), 'Total Allocated');
    set('stat-spent', t.spent === null ? cr(t.sanctioned) : cr(t.spent),
        t.spent === null ? `Total ${sancLabel}` : 'Total Spent');
  }
  // What a reader came to find out: how much of the money went unused, and
  // what share was used. Both are computed only where the state publishes
  // expenditure — otherwise they say so rather than standing in for it.
  const canCompute = t.spent !== null && t.allocated !== null && t.allocated > 0;
  const unspent = canCompute ? Math.max(0, t.allocated - t.spent) : null;
  set('stat-unspent', canCompute ? cr(unspent) : '—',
      canCompute ? 'Allocated but unspent' : 'Expenditure not published');
  set('stat-util', canCompute ? `${((t.spent / t.allocated) * 100).toFixed(0)}%` : '—',
      canCompute ? 'Funds used' : 'Cannot be computed');

  const coverage = document.getElementById('hero-coverage');
  if (coverage) {
    const years = state.years;
    const span = years.length ? `${years[0]} to ${years[years.length - 1]}` : 'the years published';
    coverage.textContent = `${state.def.nameEn}: ${t.records.toLocaleString('en-IN')} fund records, ${span}. `;
  }
}

// ── Bootstrap ───────────────────────────────────────────────
async function init() {
  const savedTheme = localStorage.getItem('nt_theme') || 'light';
  const applyTheme = (t) => {
    document.documentElement.setAttribute('data-theme', t);
    localStorage.setItem('nt_theme', t);
    const btn = document.getElementById('theme-toggle');
    if (btn) btn.setAttribute('aria-checked', String(t === 'dark'));
  };
  applyTheme(savedTheme);
  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
  });

  const base = import.meta.env.BASE_URL || '/';

  const yearEl = document.getElementById('footer-year');
  if (yearEl) yearEl.textContent = String(new Date().getFullYear());

  applyLanguage(lang);
  setupMemberPage();
  setupNavToggle();
  setupSorting();
  initIndiaMap();

  document.querySelectorAll('.map-btn[data-india-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.map-btn[data-india-mode]').forEach(b => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      indiaMapMode = btn.getAttribute('data-india-mode') || 'LS';
      updateIndiaMap();
    });
  });
  document.querySelectorAll('.map-btn[data-india-zoom]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!indiaMap) return;
      const z = btn.getAttribute('data-india-zoom');
      if (z === 'UP') indiaMap.setView([26.85, 80.9], 7);
      else if (z === 'RAJ') indiaMap.setView([26.9, 73.8], 7);
      else indiaMap.setView([22.8, 79.5], 5);
    });
  });

  document.getElementById('lang-toggle')?.addEventListener('click', () => {
    applyLanguage(lang === 'en' ? 'hi' : 'en');
  });
  document.getElementById('export-csv-btn')?.addEventListener('click', exportFilteredCSV);

  // Two waves. The first is everything a reader sees before they have chosen
  // anything; the second is the material that only a member page needs — past
  // affidavits, biographies, social accounts — which used to hold up the whole
  // page for another 620 KB.
  const [bundles, upMyNeta, rajMyNeta, lsMyNeta, upVS, nevaRows, sansadRows, prsRows, allStatesMyNeta, allStatesNeva] = await Promise.all([
    Promise.all(STATES.map(st => fetchCSV(st.fundUrlIsLocal ? `${base}${st.fundUrl}` : st.fundUrl)
      .then(rows => buildStateData(st, rows)))),
    fetchCSV(`${base}data/MyNeta_UP_2022.csv`),
    fetchCSV(`${base}data/MyNeta_Rajasthan_2023.csv`),
    fetchCSV(`${base}data/MyNeta_LokSabha_2024.csv`),
    fetchCSV(`${base}data/UP_VidhanSabha_18_MLAs.csv`),
    fetchCSV(`${base}data/UP_NeVA_Member_Activeness.csv`),
    fetchCSV(`${base}data/Sansad_LokSabha_18_MPs.csv`),
    fetchCSV(`${base}data/PRS_LokSabha_18_Activeness.csv`),
    fetchCSV(`${base}data/MyNeta_AllStates_MLAs.csv`),
    fetchCSV(`${base}data/NeVA_AllStates_Members.csv`),
  ]);
  for (const b of bundles) if (b.rows.length) stateBundles.set(b.code, b);

  mynetaData = { UP: upMyNeta, RAJ: rajMyNeta, LS: lsMyNeta };
  upVidhanData = upVS;
  nevaActiveness = nevaRows;
  sansadLsData = sansadRows;
  prsLsData = prsRows;
  loadSecondaryData(base);
  populateProfileDropdown();
  renderProfiles();
  renderActivenessSection();
  setupIssueHeatmap();
  setupMapLazyLoad();
  setupHomeUnifiedSearch();
  initRagChatbot({
    getData: () => ({
      stateBundles,
      mynetaData, upVidhanData, nevaActiveness, sansadLsData, prsLsData, wikiBiosData,
    }),
    openProfileModal,
    normConst,
    num,
    fmt,
    loadNevaQuestions,
  });

  document.querySelectorAll('.profile-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.profile-tab').forEach(b => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      activeProfileScope = btn.getAttribute('data-profile-scope') || 'STATE';
      populateProfileDropdown();
      renderProfiles();
    });
  });
  document.getElementById('constituency-dropdown')?.addEventListener('change', e => {
    renderUnifiedCard(e.target.value);
  });
  document.getElementById('profile-search')?.addEventListener('input', debounce(renderProfiles, 200));

  mynetaAllStates = allStatesMyNeta;
  nevaAllStates = allStatesNeva;
  stateIndex = buildStateIndex();
  if (!stateIndex.has(activeStateName)) {
    activeStateName = [...stateIndex.keys()][0] || 'Uttar Pradesh';
  }
  buildStateSwitcher();
  selectState(activeStateName);

  // The BI studio is Graphic Walker plus React and react-dom: 4.9 MB of
  // JavaScript for a drawer most readers never open. It is imported the first
  // time the drawer is opened, not on page load.
  setupBiStudio();

  document.querySelectorAll('.map-btn[data-mla-view]').forEach(btn => {
    btn.addEventListener('click', () => {
      const view = btn.getAttribute('data-mla-view');
      document.querySelectorAll('.map-btn[data-mla-view]').forEach(b => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', String(active));
      });
      const tablePane = document.getElementById('mla-table-pane');
      const rankGrid = document.getElementById('ranking-grid');
      if (tablePane) tablePane.hidden = view !== 'table';
      if (rankGrid) rankGrid.hidden = view !== 'rankings';
    });
  });


  document.getElementById('mla-search')?.addEventListener('input', debounce(applyFilters, 220));
  document.getElementById('district-filter')?.addEventListener('change', applyFilters);
  document.getElementById('year-filter')?.addEventListener('change', applyFilters);
  document.getElementById('house-filter')?.addEventListener('change', applyFilters);

  // Last: a shared link such as #/seat/uttar-pradesh/ac:44 can only resolve
  // once the fund bundles and the state index exist.
  initRouter(handleRoute);
}

/**
 * Datasets only the member page needs. Loaded after first paint; when one is
 * already open, it is re-rendered so the history and biography appear without
 * the reader having to do anything.
 */
async function loadSecondaryData(base) {
  const [upMyNeta17, rajMyNeta18, lsMyNeta19, wikiRows, socialRows] = await Promise.all([
    fetchCSV(`${base}data/MyNeta_UP_2017.csv`),
    fetchCSV(`${base}data/MyNeta_Rajasthan_2018.csv`),
    fetchCSV(`${base}data/MyNeta_LokSabha_2019.csv`),
    fetchCSV(`${base}data/Wikipedia_Neta_Bios.csv`),
    fetchCSV(`${base}data/Neta_Social_Links.csv`),
  ]);
  mynetaHist = { UP: upMyNeta17, RAJ: rajMyNeta18, LS: lsMyNeta19 };
  wikiBiosData = wikiRows;
  socialLinksData = socialRows;

  if (!document.getElementById('member-view')?.hidden) handleRoute(parseHash());
}

// ── Constituency map ────────────────────────────────────────
// The Lok Sabha boundary file is 1.9 MB and the assembly file 4.7 MB. Drawing
// the map on page load made every visitor pay for geometry before they had
// read the first figure; it now loads as the map comes into view.
function setupMapLazyLoad() {
  const el = document.getElementById('india-constituency-map');
  if (!el) return;
  if (typeof IntersectionObserver === 'undefined') { updateIndiaMap(); return; }

  const observer = new IntersectionObserver(entries => {
    if (!entries.some(e => e.isIntersecting)) return;
    observer.disconnect();
    updateIndiaMap();
  }, { rootMargin: '400px' });
  observer.observe(el);
}

// ── Analyst drawer (Graphic Walker) ─────────────────────────
let biStudioMounted = false;

function setupBiStudio() {
  const drawer = document.getElementById('advanced-drawer');
  if (!drawer) return;

  drawer.addEventListener('toggle', async () => {
    if (!drawer.open) return;
    setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
    if (biStudioMounted) return;
    biStudioMounted = true;

    const host = document.getElementById('bi-explorer-root');
    if (host) host.innerHTML = '<div class="loading-row"><span class="spinner"></span> Loading the chart builder…</div>';

    const records = [...stateBundles.values()].flatMap(b => b.rows.map(r => ({
      state: b.def.nameEn,
      year: r.year,
      house: r.house,
      district: r.district || 'State-wide',
      allocated: r.allocated,
      sanctioned: r.sanctioned,
      spent: r.spent === null ? 0 : r.spent,
      remaining: r.remaining === null ? 0 : r.remaining,
    })));

    try {
      const { mountExplorer } = await import('./explorer.jsx');
      mountExplorer(host, records, nevaActiveness);
    } catch (err) {
      console.warn('BI studio failed to load', err);
      biStudioMounted = false;
      if (host) host.innerHTML = '<p class="method-note">The chart builder could not be loaded. Reload the page to try again.</p>';
    }
  });
}

// ── Mobile navigation ───────────────────────────────────────
// Below the tablet breakpoint the primary nav collapses behind this button.
// Without it the site had no navigation at all on a phone.
function setupNavToggle() {
  const btn = document.getElementById('nav-toggle');
  const links = document.getElementById('nav-links');
  if (!btn || !links) return;

  const setOpen = open => {
    links.classList.toggle('is-open', open);
    btn.setAttribute('aria-expanded', String(open));
    btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  };

  btn.addEventListener('click', () => setOpen(!links.classList.contains('is-open')));
  // Any choice inside the menu closes it, including the language and theme
  // buttons — leaving it open would cover the thing the user just asked for.
  links.addEventListener('click', e => {
    if (e.target.closest('a, button')) setOpen(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && links.classList.contains('is-open')) { setOpen(false); btn.focus(); }
  });
}

// ── Methodology page ────────────────────────────────────────
// Definitions and caveats are part of the data, not an afterthought: a figure
// a reader cannot interrogate is a figure they are right not to trust.
let methodologyRendered = false;

async function renderMethodology() {
  const box = document.getElementById('methodology-body');
  if (!box || methodologyRendered) return;
  methodologyRendered = true;

  const base = import.meta.env.BASE_URL || '/';
  let manifest = null;
  try {
    const res = await fetch(`${base}data/manifest.json`);
    if (res.ok) manifest = await res.json();
  } catch { /* the page still renders without it */ }

  const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const rows = (manifest?.datasets || []).map(d => `
    <tr>
      <td data-label="Dataset">${esc(d.title)}</td>
      <td data-label="Source">${esc(d.source)}</td>
      <td class="num" data-label="Rows">${d.rows ? Number(d.rows).toLocaleString('en-IN') : '—'}</td>
      <td data-label="File updated">${esc(d.updated || '—')}</td>
      <td data-label="Licence">${esc(d.licence || '—')}</td>
    </tr>`).join('');

  const capabilityRows = STATES.map(st => {
    const c = st.capabilities;
    const mark = on => on ? '<span class="cap-yes">Yes</span>' : '<span class="cap-no">Not published</span>';
    return `<tr>
      <td data-label="State">${esc(st.nameEn)}</td>
      <td data-label="Allocation">${mark(c.allocation)}</td>
      <td data-label="Expenditure">${mark(c.spend)}</td>
      <td data-label="Assembly activeness">${mark(c.activeness)}</td>
      <td data-label="Affidavits">${mark(c.affidavits)}</td>
    </tr>`;
  }).join('');

  box.innerHTML = `
    <p class="method-lede">
      Every number here is copied from a government portal and nothing is modelled or
      estimated. Where a state does not publish a figure, this portal shows
      &ldquo;&mdash;&rdquo; rather than a substitute. Missing data is never treated as a
      good score.
    </p>

    <h2>What the money words mean</h2>
    <dl class="method-dl">
      <dt>Allocated</dt><dd>What the state budgeted to the member for that financial year. Entitlement, not cash in hand.</dd>
      <dt>Opening balance</dt><dd>Unspent money carried in from the previous year. Allocated + opening is what is actually available.</dd>
      <dt>Sanctioned</dt><dd>Works approved by the district authority. An approval, not a payment.</dd>
      <dt>Expenditure (spent)</dt><dd>Money actually paid out against those works. Only some states publish this.</dd>
      <dt>Committed</dt><dd>Money promised to sanctioned work that has not yet been paid.</dd>
      <dt>Remaining balance</dt><dd>Available funds less what has been spent or committed.</dd>
      <dt>Utilisation %</dt><dd>Expenditure &divide; allocated, for the years shown. Computed only where a state publishes expenditure; otherwise &ldquo;&mdash;&rdquo;.</dd>
    </dl>

    <h2>What each state actually publishes</h2>
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th scope="col">State</th><th scope="col">Allocation</th><th scope="col">Expenditure</th><th scope="col">Assembly activeness</th><th scope="col">Affidavits</th></tr></thead>
        <tbody>${capabilityRows}</tbody>
      </table>
    </div>
    <p class="method-note">
      Rajasthan's portal publishes financial sanction but never expenditure, so this
      portal does not report Rajasthan spending. Odisha publishes only what an MLA
      <em>recommended</em> per work, which is why its column is labelled Recommended.
      Reading a sanction as money spent is the single most common error in reporting on
      these schemes.
    </p>

    <h2>Datasets on this page</h2>
    <div class="table-wrap">
      <table class="data-table">
        <thead><tr><th scope="col">Dataset</th><th scope="col">Source</th><th scope="col" class="num">Rows</th><th scope="col">File updated</th><th scope="col">Licence</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="5">Manifest not available.</td></tr>'}</tbody>
      </table>
    </div>
    <p class="method-note">
      &ldquo;File updated&rdquo; is when this repository's copy last changed, which is the
      closest honest proxy for when the source was read. It is not the date the
      government portal itself was updated.
    </p>

    <h2>Known limits</h2>
    <ul class="method-list">
      <li>Only three states publish MLA-LAD data in a scrapable form. Most publish an allocation figure and nothing else.</li>
      <li>Names are matched across portals by constituency and transliterated name. Two members sharing a name in different seats are kept apart by seat number, but a mismatch is still possible &mdash; please report one.</li>
      <li>Affidavit figures are self-declared by candidates at nomination and are not audited.</li>
      <li>A pending criminal case is an allegation, not a conviction.</li>
      <li>Assembly activeness counts questions asked. It measures participation, not quality.</li>
    </ul>

    <h2>Found an error?</h2>
    <p>
      Open an issue at
      <a href="https://github.com/pratap1997/mp-mla-lad-fundn/issues" target="_blank" rel="noopener noreferrer">github.com/pratap1997/mp-mla-lad-fundn</a>
      with the member, the figure and what you believe is correct. Corrections to the
      source portals are made by the authorities who publish them; this portal mirrors
      what they publish.
    </p>
  `;
}


/**
 * MyNeta rows for the current scope: the selected state, or the Lok Sabha.
 * State rows come from the combined all-states export, so every state the
 * scraper covers is selectable, not just the three with fund portals.
 */
function profileRows() {
  if (activeProfileScope === 'LS') return mynetaData.LS || [];
  return activeEntry()?.myneta || [];
}

/** NeVA row for a constituency in the active state, if the house is onboarded. */
function nevaRowFor(constKey) {
  const target = normConst(constKey);
  return (activeEntry()?.neva || []).find(m => normConst(m.constituency) === target) || null;
}

function populateProfileDropdown() {
  const sel = document.getElementById('constituency-dropdown');
  const card = document.getElementById('unified-neta-card');
  if (!sel) return;
  if (card) card.hidden = true;
  const isUp = activeProfileScope === 'STATE' && activeStateName === 'Uttar Pradesh' && upVidhanData.length;
  const rows = isUp
    ? upVidhanData.map(u => ({ key: u.ac_name_en || u.mla_name_en, label: `${u.ac_name_en} — ${u.mla_name_en} (${u.party_short || u.party_en})` }))
    : profileRows().map(m => ({ key: m['Constituency'], label: `${m['Constituency']} — ${m['Candidate']} (${m['Party']})` }));

  rows.sort((a, b) => a.label.localeCompare(b.label));
  sel.innerHTML = `<option value="">Select Constituency / Neta (${rows.length})...</option>` +
    rows.map(r => `<option value="${r.key.replace(/"/g, '&quot;')}">${r.label}</option>`).join('');
}

function renderUnifiedCard(constKey) {
  const card = document.getElementById('unified-neta-card');
  if (!card) return;
  if (!constKey) { card.hidden = true; return; }

  const norm = normConst;
  const target = norm(constKey);

  const vs = activeProfileScope === 'UP' ? upVidhanData.find(u => norm(u.ac_name_en) === target) : null;
  const mn = (mynetaData[activeProfileScope] || []).find(m => norm(m['Constituency']) === target);
  const neva = activeProfileScope === 'UP' ? findNevaMatch(constKey, vs, mn) : null;
  const ladRows = activeProfileScope === 'UP' ? ladRowsForAc(vs?.ac_name_en || constKey) : [];

  const totAlloc = ladRows.reduce((s, r) => s + num(r['Allocated Funds (Lakhs)']), 0);
  const totSpent = ladRows.reduce((s, r) => s + num(r['Expenditure (Lakhs)']), 0);
  const pct = totAlloc > 0 ? ((totSpent / totAlloc) * 100).toFixed(1) : '—';

  const titleName = vs ? `${vs.mla_name_en} (${vs.mla_name_hi})` : (mn ? mn['Candidate'] : constKey);
  const subPlace = vs ? `${vs.ac_name_en} (${vs.ac_name_hi}) • ${vs.district_en}` : (mn ? mn['Constituency'] : '');

  card.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:.75rem">
      <div style="display:flex;align-items:center;gap:.85rem">
        ${neva?.photo_url ? `<img src="${neva.photo_url}" alt="${titleName}" class="profile-photo" style="width:56px;height:56px" />` : ''}
        <div>
          <h3 style="font-size:1.1rem;color:var(--color-text)">${titleName}</h3>
          <p style="font-size:.85rem;color:var(--color-text-secondary)">${subPlace}</p>
        </div>
      </div>
      <div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap">
        <span class="house-badge house-badge--vs">${vs ? (vs.party_short || vs.party_en) : (mn ? mn['Party'] : activeProfileScope)}</span>
        <button type="button" id="open-full-profile-btn" class="btn-export">Full Profile &amp; Questions &rarr;</button>
      </div>
    </div>
    <div class="unified-grid">
      <div class="unified-col">
        <h4>Official Assembly / House Info</h4>
        ${vs ? `
          <div><strong>Constituency:</strong> ${vs.ac_name_en} / ${vs.ac_name_hi}</div>
          <div><strong>District:</strong> ${vs.district_en} (${vs.district_hi})</div>
          <div><strong>DOB:</strong> ${neva?.dob || vs.dob || '—'} ${neva?.father_name ? `| <strong>Father:</strong> ${neva.father_name}` : ''}</div>
          <div><strong>Contact:</strong> ${neva?.phone || vs.phone || '—'} ${(neva?.email || vs.email) ? `• ${neva?.email || vs.email}` : ''}</div>
          <div><a href="${vs.profile_url}" target="_blank" rel="noopener noreferrer" style="color:var(--color-primary);font-weight:600">UP Vidhan Sabha Official Profile &rarr;</a></div>
        ` : '<div>Select UP MLAs tab for full Vidhan Sabha profile details.</div>'}
      </div>
      <div class="unified-col">
        <h4>MyNeta Affidavit Summary</h4>
        ${mn ? `
          <div><strong>Party:</strong> ${mn['Party']}</div>
          <div><strong>Criminal Cases:</strong> <strong style="color:${Number(mn['Criminal Cases']) > 0 ? 'var(--color-danger)' : 'var(--color-success)'}">${mn['Criminal Cases']}</strong></div>
          <div><strong>Education:</strong> ${mn['Education'] || neva?.education || '—'}</div>
          <div><strong>Assets:</strong> ${mn['Assets Display'] || '—'}</div>
          <div><strong>Liabilities:</strong> ${mn['Liabilities Display'] || '—'}</div>
          <div><a href="${mn['MyNeta URL']}" target="_blank" rel="noopener noreferrer" style="color:var(--color-primary);font-weight:600">View Full MyNeta Affidavit &rarr;</a></div>
        ` : '<div>No matching MyNeta winner record found.</div>'}
      </div>
      <div class="unified-col">
        <h4>Assembly Activeness (NeVA)</h4>
        ${neva ? `
          <div><strong>Questions Asked:</strong> <strong>${neva.q_total_18}</strong> (Starred: ${neva.q_starred_18}, Unstarred: ${neva.q_unstarred_18})</div>
          <div><strong>Notices Raised:</strong> ${neva.notices_18} &bull; <strong>Committees:</strong> ${neva.committees_18}</div>
          <div><a href="${neva.neva_url}" target="_blank" rel="noopener noreferrer" style="color:var(--color-primary);font-weight:600">UP NeVA Official Page &rarr;</a></div>
        ` : '<div>NeVA activeness data available for UP 18th Assembly MLAs.</div>'}
      </div>
      <div class="unified-col">
        <h4>MLA-LAD Fund Performance</h4>
        ${ladRows.length ? `
          <div><strong>Years Tracked:</strong> ${ladRows.length}</div>
          <div><strong>Allocated:</strong> ₹${fmt(totAlloc)} Lakhs</div>
          <div><strong>Spent:</strong> ₹${fmt(totSpent)} Lakhs</div>
          <div><strong>Utilisation:</strong> <strong>${pct}%</strong></div>
        ` : '<div>LAD fund breakdown available for UP MLAs in the main table above.</div>'}
      </div>
    </div>
  `;
  card.hidden = false;
  document.getElementById('open-full-profile-btn')?.addEventListener('click', () => {
    openProfileModal(constKey, activeProfileScope);
  });
}

function findVidhanMatch(rawName, myneta) {
  if (!upVidhanData.length) return null;
  const norm = normConst;
  if (myneta && myneta['Constituency']) {
    const c = norm(myneta['Constituency']);
    const hit = upVidhanData.find(u => norm(u.ac_name_en) === c);
    if (hit) return hit;
  }
  const clean = (rawName || '').toLowerCase();
  return upVidhanData.find(u => {
    const ac = (u.ac_name_hi || '').trim().toLowerCase();
    const nm = (u.mla_name_hi || '').replace(/^श्री\s+|^श्रीमती\s+|^डॉ\.\s+/, '').trim().toLowerCase();
    return (ac && clean.includes(ac)) || (nm && clean.includes(nm));
  }) || null;
}

/**
 * Open a profile. `scope` is 'LS' for the Lok Sabha or 'STATE' for the
 * selected state; the legacy per-state codes the map still passes ('UP',
 * 'RAJ', …) are treated as 'STATE' so one caller does not have to know which
 * state is active.
 */
function openProfileModal(constKey, scope) {
  const stateSlug = scope === 'LS' ? LS_SLUG : slugify(activeStateName);
  navigate(seatRoute(stateSlug, constKey));
}

/** Fill the member page for a constituency. See openProfileModal for `scope`. */
function renderMemberProfile(constKey, scope) {
  const norm = normConst;
  const target = norm(constKey);
  const isLS = scope === 'LS';
  const entry = activeEntry();
  const isUp = !isLS && activeStateName === 'Uttar Pradesh';

  const mnPool = isLS ? (mynetaData.LS || []) : (entry?.myneta || []);
  const histKey = isLS ? 'LS' : (activeStateName === 'Rajasthan' ? 'RAJ' : 'UP');
  const wikiScope = isLS ? 'LS' : (activeStateName === 'Rajasthan' ? 'RAJ' : 'UP');

  const vs = isUp ? upVidhanData.find(u => norm(u.ac_name_en) === target) : null;
  const mn = mnPool.find(m => norm(m['Constituency']) === target);
  const candName = (mn?.['Candidate'] || vs?.mla_name_en || '').toLowerCase().replace(/[^a-z\s]/g, '').trim();
  const mnPrev = (mynetaHist[histKey] || []).find(m => {
    const nm = (m['Candidate'] || '').toLowerCase().replace(/[^a-z\s]/g, '').trim();
    return (candName && nm && (nm === candName || nm.includes(candName) || candName.includes(nm)))
      || norm(m['Constituency']) === target;
  }) || null;

  // UP keeps its richer purpose-built join; every other state uses the
  // combined NeVA export, mapped onto the same shape the modal expects.
  let neva = null;
  if (isUp) {
    neva = findNevaMatch(constKey, vs, mn);
  } else if (!isLS) {
    const row = nevaRowFor(constKey);
    if (row) {
      neva = {
        name_en: row.name, name_hi: row.name_alt, constituency_hi: row.constituency,
        party_hi: row.party, photo_url: row.photo_url, neva_url: row.neva_url,
        father_name: row.father_name, dob: row.dob, birthplace: row.birthplace,
        email: row.email, phone: row.phone, caste_category: row.caste_category,
        education: row.education, interests: row.interests,
        q_total_18: row.q_total, q_starred_18: row.q_starred,
        q_unstarred_18: row.q_unstarred, q_short_18: row.q_short,
        notices_18: row.notices, committees_18: row.committees,
        q_by_year_json: row.q_by_year_json, member_id: row.member_id,
      };
    }
  }

  const sansad = isLS ? sansadLsData.find(s => norm(s.constituency) === target) : null;
  const prs = isLS ? prsLsData.find(p => norm(p['Constituency']) === target) : null;
  const wiki = wikiBiosData.find(w => w.scope === wikiScope && norm(w.constituency) === target) || null;
  const social = socialLinksData.find(s => s.scope === wikiScope && norm(s.constituency) === target) || null;
  const ladRows = (!isLS && entry?.bundle) ? seatRows(entry.bundle, vs?.ac_name_en || constKey) : [];

  renderWholesomeModal({
    titleText: constKey,
    vs,
    myneta: mn,
    mynetaPrev: mnPrev,
    neva,
    sansad,
    prs,
    wiki,
    social,
    ladRows,
    fallbackDistrict: vs?.district_en || sansad?.state || prs?.['State'] || '',
    fallbackHouse: isLS ? 'Lok Sabha' : `Vidhan Sabha · ${activeStateName}`,
  });
}

function findMyNetaMatch(rawName) {
  const list = mynetaData.UP || [];
  if (!list.length || !rawName) return null;
  const clean = rawName.toLowerCase();
  return list.find(m => {
    const c = (m['Constituency'] || '').toLowerCase().replace(/\s*\(sc\)|\s*\(st\)/g, '').trim();
    return c && clean.includes(c);
  }) || null;
}

function renderProfiles() {
  const tbody = document.getElementById('profiles-tbody');
  const meta = document.getElementById('profiles-meta');
  if (!tbody) return;
  const q = (document.getElementById('profile-search')?.value || '').toLowerCase();
  const norm = normConst;
  const mnLsMap = {};
  if (activeProfileScope === 'LS') {
    (mynetaData.LS || []).forEach(m => { mnLsMap[norm(m['Constituency'])] = m; });
  }
  const stateRows = profileRows();
  const sourceRows = activeProfileScope === 'LS' && sansadLsData.length
    ? sansadLsData.map(s => {
        const mn = mnLsMap[norm(s.constituency)];
        return {
          'Candidate': s.name || mn?.['Candidate'] || '',
          'Constituency': s.constituency || mn?.['Constituency'] || '',
          'Party': s.party_short || s.party_full || mn?.['Party'] || '',
          'Education': mn?.['Education'] || s.education || '',
          'Assets Display': mn?.['Assets Display'] || '—',
          'Criminal Cases': mn?.['Criminal Cases'] ?? '—',
          'MyNeta URL': mn?.['MyNeta URL'] || '',
          _sub: s.state || '',
        };
      })
    : stateRows;

  const rows = sourceRows.filter(r => {
    if (!q) return true;
    return (r['Candidate'] || '').toLowerCase().includes(q)
      || (r['Constituency'] || '').toLowerCase().includes(q)
      || (r['Party'] || '').toLowerCase().includes(q)
      || (r._sub || '').toLowerCase().includes(q);
  });

  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="8" class="loading-row">No matching profiles found.</td></tr>';
    if (meta) meta.textContent = '';
    return;
  }

  const slice = rows.slice(0, 120);
  tbody.innerHTML = slice.map(r => {
    const casesRaw = r['Criminal Cases'];
    const cases = casesRaw === '—' ? null : (parseInt(casesRaw || 0, 10) || 0);
    const caseColor = cases === null ? 'var(--color-text-muted)' : (cases > 0 ? 'var(--color-danger)' : 'var(--color-success)');
    const isUpState = activeProfileScope === 'STATE' && activeStateName === 'Uttar Pradesh';
    const vs = isUpState ? upVidhanData.find(u => norm(u.ac_name_en) === norm(r['Constituency'])) : null;
    const nv = activeProfileScope === 'STATE' ? nevaRowFor(r['Constituency']) : null;
    const constAttr = (r['Constituency'] || '').replace(/"/g, '&quot;');
    return `<tr data-const="${constAttr}" data-scope="${activeProfileScope}">
      <td>
        <div class="mla-name">${r['Candidate'] || ''}</div>
        ${vs ? `<div class="mla-area">${vs.mla_name_hi} &bull; ${vs.district_en}</div>`
             : (nv?.q_total ? `<div class="mla-area">${nv.q_total} questions asked</div>`
             : (r._sub ? `<div class="mla-area">${r._sub}</div>` : ''))}
      </td>
      <td>${r['Constituency'] || ''}</td>
      <td>${r['Party'] || ''}</td>
      <td class="num" style="color:${caseColor};font-weight:700">${cases}</td>
      <td>${r['Education'] || '—'}</td>
      <td class="num">${r['Assets Display'] || '—'}</td>
      <td class="num">${r['Liabilities Display'] || '—'}</td>
      <td>
        ${r['MyNeta URL'] ? `<a href="${r['MyNeta URL']}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" style="color:var(--color-primary);font-weight:600">Affidavit &rarr;</a>` : '—'}
        ${vs ? `<br/><a href="${vs.profile_url}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" style="color:var(--color-accent);font-weight:600;font-size:.76rem">Vidhan Sabha &rarr;</a>` : ''}
      </td>
    </tr>`;
  }).join('');

  tbody.querySelectorAll('tr[data-const]').forEach(tr => {
    tr.addEventListener('click', () => {
      openProfileModal(tr.getAttribute('data-const'), tr.getAttribute('data-scope'));
    });
  });

  if (meta) {
    const where = activeProfileScope === 'LS' ? 'Lok Sabha' : activeStateName;
    meta.textContent = `Showing ${slice.length} of ${rows.length} ${where} profiles — click any row for the full profile`;
  }
}

/**
 * Activeness for whichever state is selected, from the combined NeVA export
 * (scrape_neva.py). Field names come from that file — q_total, q_starred and
 * so on — rather than the UP-only q_total_18 the first version used, so every
 * onboarded house renders through the same code.
 */
function renderActivenessSection() {
  const entry = activeEntry();
  const rows = entry?.neva || [];
  const kpiEl = document.getElementById('activeness-kpis');
  const n = v => parseInt(v || 0, 10) || 0;

  [nevaYearChart, nevaTypeChart, nevaTopChart].forEach(c => c?.destroy());
  nevaYearChart = nevaTypeChart = nevaTopChart = null;
  if (!rows.length) {
    if (kpiEl) kpiEl.innerHTML = '';
    return;
  }

  let totQ = 0, totStarred = 0, totUnstarred = 0, totShort = 0, totNotices = 0, activeMembers = 0;
  const yearTotals = {};
  rows.forEach(m => {
    const q = n(m.q_total);
    totQ += q;
    totStarred += n(m.q_starred);
    totUnstarred += n(m.q_unstarred);
    totShort += n(m.q_short);
    totNotices += n(m.notices);
    if (q > 0) activeMembers += 1;
    if (m.q_by_year_json) {
      try {
        Object.entries(JSON.parse(m.q_by_year_json)).forEach(([yr, cnt]) => {
          if (yr && yr !== 'Unknown') yearTotals[yr] = (yearTotals[yr] || 0) + (Number(cnt) || 0);
        });
      } catch {}
    }
  });

  if (kpiEl) {
    kpiEl.innerHTML = `
      <div class="kpi-chip"><div class="kpi-chip-val">${totQ.toLocaleString('en-IN')}</div><div class="kpi-chip-lbl">Total Questions</div></div>
      <div class="kpi-chip"><div class="kpi-chip-val">${totStarred.toLocaleString('en-IN')}</div><div class="kpi-chip-lbl">Starred</div></div>
      <div class="kpi-chip"><div class="kpi-chip-val">${totUnstarred.toLocaleString('en-IN')}</div><div class="kpi-chip-lbl">Unstarred</div></div>
      <div class="kpi-chip"><div class="kpi-chip-val">${totShort.toLocaleString('en-IN')}</div><div class="kpi-chip-lbl">Short Notice</div></div>
      <div class="kpi-chip"><div class="kpi-chip-val">${totNotices.toLocaleString('en-IN')}</div><div class="kpi-chip-lbl">Notices Raised</div></div>
      <div class="kpi-chip"><div class="kpi-chip-val">${activeMembers} / ${rows.length}</div><div class="kpi-chip-lbl">Members Asking Questions</div></div>
    `;
  }

  const years = Object.keys(yearTotals).sort();
  const yrEl = document.getElementById('neva-year-chart');
  setPanelAvailability('neva-year-chart', years.length > 0,
    `${entry.nameEn}'s NeVA portal does not date its questions, so a year-wise trend cannot be drawn.`);
  if (yrEl && years.length) {
    nevaYearChart = new Chart(yrEl, {
      type: 'bar',
      data: { labels: years, datasets: [{ label: 'Questions Asked', data: years.map(y => yearTotals[y]), backgroundColor: '#1a4fa0' }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } },
    });
  }

  const typeEl = document.getElementById('neva-type-chart');
  setPanelAvailability('neva-type-chart', totQ > 0,
    `${entry.nameEn} publishes member profiles on NeVA but no questions.`);
  if (typeEl && totQ > 0) {
    nevaTypeChart = new Chart(typeEl, {
      type: 'doughnut',
      data: {
        labels: ['Unstarred', 'Starred', 'Short Notice'],
        datasets: [{ data: [totUnstarred, totStarred, totShort], backgroundColor: ['#2563eb', '#e8650a', '#059669'] }],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } },
    });
  }

  const top15 = [...rows].sort((a, b) => n(b.q_total) - n(a.q_total)).slice(0, 15).filter(m => n(m.q_total) > 0);
  const topEl = document.getElementById('neva-top-chart');
  setPanelAvailability('neva-top-chart', top15.length > 0,
    `No member of ${entry.nameEn}'s assembly has questions recorded on NeVA.`);
  if (topEl && top15.length) {
    nevaTopChart = new Chart(topEl, {
      type: 'bar',
      data: {
        labels: top15.map(m => `${m.name}${m.constituency ? ` (${m.constituency})` : ''}`),
        datasets: [
          { label: 'Unstarred', data: top15.map(m => n(m.q_unstarred)), backgroundColor: '#2563eb' },
          { label: 'Starred', data: top15.map(m => n(m.q_starred)), backgroundColor: '#e8650a' },
        ],
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        scales: { x: { stacked: true }, y: { stacked: true } },
        onClick: (_evt, els) => {
          if (!els.length) return;
          const m = top15[els[0].index];
          if (m?.constituency) openProfileModal(m.constituency, 'STATE');
        },
      },
    });
  }
}

// ── Homepage India Constituency Map (Lok Sabha & Vidhan Sabha) ─

function initIndiaMap() {
  const el = document.getElementById('india-constituency-map');
  if (!el || indiaMap) return;
  const indiaBounds = [[5.5, 66.5], [38.0, 99.0]];
  indiaMap = L.map(el, {
    maxBounds: indiaBounds,
    maxBoundsViscosity: 1.0,
    minZoom: 4,
    maxZoom: 12,
    zoomSnap: 0.25,
    attributionControl: true,
    // A full-width map that eats the wheel traps the reader: scrolling the
    // page over it zoomed the map instead of moving on. Zoom turns on only
    // once the reader has clicked into the map, and off again when they leave.
    scrollWheelZoom: false,
  }).fitBounds(INDIA_VIEW);
  indiaMap.attributionControl.setPrefix('');
  indiaMap.attributionControl.addAttribution('Boundaries: DataMeet &amp; 2024 Maps Supplement');
  indiaLayerGroup = L.layerGroup().addTo(indiaMap);
  indiaHighlightLayer = L.layerGroup().addTo(indiaMap);

  indiaMap.on('click focus', () => indiaMap.scrollWheelZoom.enable());
  indiaMap.on('mouseout blur', () => indiaMap.scrollWheelZoom.disable());

  // Track whether the reader has moved the map themselves. Until they have, a
  // resize refits India rather than leaving a phone on an arbitrary crop.
  indiaMap.on('zoomstart dragstart', () => { indiaMapTouched = true; });
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(debounce(() => {
      indiaMap.invalidateSize();
      if (!indiaMapTouched) indiaMap.fitBounds(INDIA_VIEW);
    }, 150)).observe(el);
  }
}

async function updateIndiaMap() {
  if (!indiaMap || !indiaLayerGroup) return;
  indiaLayerGroup.clearLayers();
  indiaHighlightLayer?.clearLayers();
  const base = import.meta.env.BASE_URL || '/';

  if (indiaMapMode === 'LS') {
    const lsGeo = await fetchGeo('indiaLs', `${base}geo/india_ls_2024.geojson`);
    if (!lsGeo) return;
    const lsLookup = {};
    (mynetaData.LS || []).forEach(m => {
      lsLookup[normConst(m['Constituency'])] = { name: m['Candidate'], party: m['Party'], cases: m['Criminal Cases'], assets: m['Assets Display'], constKey: m['Constituency'] };
    });
    (sansadLsData || []).forEach(s => {
      const k = normConst(s.constituency);
      const prev = lsLookup[k] || {};
      lsLookup[k] = {
        ...prev,
        name: s.name || prev.name,
        party: s.party_short || s.party_full || prev.party,
        constKey: s.constituency || prev.constKey,
      };
    });
    (prsLsData || []).forEach(p => {
      const k = normConst(p['Constituency']);
      const prev = lsLookup[k] || {};
      lsLookup[k] = {
        ...prev,
        name: prev.name || p['MP Name'],
        party: prev.party || p['Party'],
        att: p['Attendance %'],
        q: p['Questions Asked'],
        constKey: prev.constKey || p['Constituency'],
      };
    });

    const layer = L.geoJSON(lsGeo, {
      style: feat => {
        const mp = lsLookup[normConst(feat.properties?.ls_name)];
        return {
          color: '#ffffff',
          weight: 0.8,
          fillColor: mp ? '#1a4fa0' : '#94a3b8',
          fillOpacity: mp ? 0.8 : 0.45,
        };
      },
      onEachFeature: (feat, lyr) => {
        const p = feat.properties || {};
        const mp = lsLookup[normConst(p.ls_name)];
        const tip = mp
          ? `<strong>${p.ls_name}</strong> (${p.state})<br/>MP: <strong>${mp.name}</strong> (${mp.party || '—'})${mp.att ? `<br/>Attendance: ${mp.att}% | Questions: ${mp.q ?? 0}` : ''}${mp.assets ? `<br/>Assets: ${mp.assets}` : ''}<br/><em>Click for full profile</em>`
          : `<strong>${p.ls_name}</strong> (${p.state})<br/>Lok Sabha Constituency`;
        lyr.bindTooltip(tip, { sticky: true });
        lyr.on('mouseover', () => lyr.setStyle({ weight: 2, color: '#e8650a', fillOpacity: 0.95 }));
        lyr.on('mouseout', () => lyr.setStyle({ weight: 0.8, color: '#ffffff', fillOpacity: mp ? 0.8 : 0.45 }));
        lyr.on('click', () => {
          openProfileModal(mp ? mp.constKey : p.ls_name, 'LS');
        });
      },
    }).addTo(indiaLayerGroup);
    indiaMap.fitBounds(layer.getBounds(), { padding: [12, 12] });
    return;
  }

  const acGeo = await fetchGeo('indiaAc', `${base}geo/india_ac.geojson`);
  if (!acGeo) return;
  const upLookup = {};
  (upVidhanData || []).forEach(u => { upLookup[normConst(u.ac_name_en)] = u; });
  const upMnLookup = {};
  (mynetaData.UP || []).forEach(m => { upMnLookup[normConst(m['Constituency'])] = m; });
  const rajMnLookup = {};
  (mynetaData.RAJ || []).forEach(m => { rajMnLookup[normConst(m['Constituency'])] = m; });

  const acLayer = L.geoJSON(acGeo, {
    style: feat => {
      const p = feat.properties || {};
      const st = (p.state || '').toUpperCase();
      const k = normConst(p.ac_name);
      const isUp = st.includes('UTTAR PRADESH') && (upLookup[k] || upMnLookup[k]);
      const isRaj = st.includes('RAJASTHAN') && rajMnLookup[k];
      return {
        color: '#ffffff',
        weight: 0.5,
        fillColor: isUp ? '#059669' : (isRaj ? '#d97706' : '#94a3b8'),
        fillOpacity: (isUp || isRaj) ? 0.6 : 0.22,
      };
    },
    onEachFeature: (feat, layer) => {
      const p = feat.properties || {};
      const st = (p.state || '').toUpperCase();
      const k = normConst(p.ac_name);
      const isUp = st.includes('UTTAR PRADESH');
      const isRaj = st.includes('RAJASTHAN');
      const vs = isUp ? upLookup[k] : null;
      const mn = isUp ? upMnLookup[k] : (isRaj ? rajMnLookup[k] : null);
      const netaLabel = vs ? `${vs.mla_name_en} (${vs.party_short || vs.party_en})` : (mn ? `${mn['Candidate']} (${mn['Party']})` : '');
      const tip = `<strong>${p.ac_name}</strong> (${p.state})<br/>Lok Sabha: ${p.pc_name || '—'}${netaLabel ? `<br/>MLA: <strong>${netaLabel}</strong><br/><em>Click for full profile</em>` : ''}`;
      layer.bindTooltip(tip, { sticky: true });
      layer.on('mouseover', () => layer.setStyle({ weight: 2, color: '#e8650a', fillOpacity: 0.82 }));
      layer.on('mouseout', () => layer.setStyle({ weight: 0.5, color: '#ffffff', fillOpacity: (vs || mn) ? 0.6 : 0.22 }));
      layer.on('click', () => {
        if (p.pc_name) renderTwoRepsCard(p.ac_name, isUp ? 'UP' : (isRaj ? 'RAJ' : 'OTHER'), p.pc_name, p.state);
        if (isUp) openProfileModal(vs ? vs.ac_name_en : (mn ? mn['Constituency'] : p.ac_name), 'UP');
        else if (isRaj) openProfileModal(mn ? mn['Constituency'] : p.ac_name, 'RAJ');
        else renderWholesomeModal({
          titleText: `${p.ac_name} (${p.state})`,
          vs: null,
          myneta: null,
          neva: null,
          ladRows: [],
          fallbackDistrict: `Lok Sabha: ${p.pc_name || '—'}`,
          fallbackHouse: 'Vidhan Sabha',
        });
      });
    },
  }).addTo(indiaLayerGroup);
  indiaMap.fitBounds(acLayer.getBounds(), { padding: [10, 10] });
}

async function focusConstituencyOnMap(mode, constName) {
  if (!indiaMap) return;
  if (indiaMapMode !== mode) {
    indiaMapMode = mode;
    document.querySelectorAll('.map-btn[data-india-mode]').forEach(b => {
      b.classList.toggle('is-active', b.getAttribute('data-india-mode') === mode);
    });
    await updateIndiaMap();
  }
  const base = import.meta.env.BASE_URL || '/';
  const geo = mode === 'LS'
    ? await fetchGeo('indiaLs', `${base}geo/india_ls_2024.geojson`)
    : await fetchGeo('indiaAc', `${base}geo/india_ac.geojson`);
  if (!geo) return;
  const target = normConst(constName);
  const feat = geo.features.find(f => normConst(mode === 'LS' ? f.properties?.ls_name : f.properties?.ac_name) === target);
  if (!feat) return;
  indiaHighlightLayer?.clearLayers();
  const hl = L.geoJSON(feat, {
    style: { color: '#e8650a', weight: 3, fillColor: '#fbbf24', fillOpacity: 0.45 },
  }).addTo(indiaHighlightLayer);
  indiaMap.fitBounds(hl.getBounds(), { maxZoom: 9, padding: [30, 30] });
}

function setupHomeUnifiedSearch() {
  const input = document.getElementById('home-neta-search');
  const box = document.getElementById('home-search-results');
  if (!input || !box) return;

  const index = [];
  const lsMerged = {};
  (mynetaData.LS || []).forEach(m => {
    lsMerged[normConst(m['Constituency'])] = {
      constKey: m['Constituency'] || '',
      name: m['Candidate'] || '',
      party: m['Party'] || '',
      state: '',
      sub: `Cases: ${m['Criminal Cases']}`,
    };
  });
  (sansadLsData || []).forEach(s => {
    const k = normConst(s.constituency);
    const prev = lsMerged[k] || {};
    lsMerged[k] = {
      constKey: s.constituency || prev.constKey || '',
      name: s.name || prev.name || '',
      party: s.party_short || s.party_full || prev.party || '',
      state: s.state || prev.state || '',
      sub: prev.sub || (s.state || ''),
    };
  });
  Object.values(lsMerged).forEach(m => {
    index.push({
      scope: 'LS',
      mode: 'LS',
      constKey: m.constKey,
      title: `${m.name} — ${m.constKey}`,
      sub: `Lok Sabha MP • ${m.party}${m.state ? ` • ${m.state}` : ''}${m.sub && m.sub !== m.state ? ` • ${m.sub}` : ''}`,
      badge: 'Lok Sabha',
      haystack: `${m.name} ${m.constKey} ${m.party} ${m.state} lok sabha mp`.toLowerCase(),
    });
  });
  (upVidhanData || []).forEach(u => {
    index.push({
      scope: 'UP',
      mode: 'AC',
      constKey: u.ac_name_en || '',
      title: `${u.mla_name_en} (${u.mla_name_hi}) — ${u.ac_name_en}`,
      sub: `UP Vidhan Sabha • ${u.district_en} • ${u.party_short || u.party_en}`,
      badge: 'UP MLA',
      haystack: `${u.mla_name_en} ${u.mla_name_hi} ${u.ac_name_en} ${u.ac_name_hi} ${u.district_en} ${u.party_short} ${u.party_en} vidhan sabha mla`.toLowerCase(),
    });
  });
  (mynetaData.RAJ || []).forEach(m => {
    index.push({
      scope: 'RAJ',
      mode: 'AC',
      constKey: m['Constituency'] || '',
      title: `${m['Candidate']} — ${m['Constituency']}`,
      sub: `Rajasthan Vidhan Sabha • ${m['Party']} • Cases: ${m['Criminal Cases']}`,
      badge: 'Raj MLA',
      haystack: `${m['Candidate']} ${m['Constituency']} ${m['Party']} rajasthan vidhan sabha mla`.toLowerCase(),
    });
  });

  input.addEventListener('input', debounce(() => {
    const q = input.value.trim().toLowerCase();
    if (q.length < 2) { box.hidden = true; return; }
    const hits = index.filter(it => it.haystack.includes(q)).slice(0, 15);
    if (!hits.length) {
      box.innerHTML = '<div style="padding:.75rem 1rem;font-size:.84rem;color:var(--color-text-muted)">No matching MP, MLA, or constituency found.</div>';
      box.hidden = false;
      return;
    }
    box.innerHTML = hits.map((h, i) => `
      <button type="button" class="home-search-item" data-idx="${i}">
        <div>
          <div class="home-search-title">${h.title}</div>
          <div class="home-search-sub">${h.sub}</div>
        </div>
        <span class="house-badge house-badge--vs">${h.badge}</span>
      </button>
    `).join('');
    box.hidden = false;
    box.querySelectorAll('.home-search-item').forEach(btn => {
      btn.addEventListener('click', () => {
        const hit = hits[Number(btn.getAttribute('data-idx'))];
        if (!hit) return;
        box.hidden = true;
        input.value = hit.title;
        focusConstituencyOnMap(hit.mode, hit.constKey);
        openProfileModal(hit.constKey, hit.scope);
      });
    });
  }, 180));

  document.addEventListener('click', e => {
    if (!e.target.closest('.home-search-wrap')) box.hidden = true;
  });
}

function debounce(fn, ms) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

function renderTwoRepsCard(acName, scope, pcName, stateName) {
  const card = document.getElementById('two-reps-card');
  if (!card) return;
  const acKey = normConst(acName);
  const pcKey = normConst(pcName);
  const sansad = sansadLsData.find(s => normConst(s.constituency) === pcKey);
  const prs = prsLsData.find(p => normConst(p['Constituency']) === pcKey);
  const mnLs = (mynetaData.LS || []).find(m => normConst(m['Constituency']) === pcKey);

  const vs = scope === 'UP' ? upVidhanData.find(u => normConst(u.ac_name_en) === acKey) : null;
  const mnAc = (mynetaData[scope] || []).find(m => normConst(m['Constituency']) === acKey);
  const neva = scope === 'UP' ? findNevaMatch(acName, vs, mnAc) : null;

  const mpName = sansad?.name || mnLs?.['Candidate'] || prs?.['MP Name'] || pcName;
  const mpParty = sansad?.party_short || mnLs?.['Party'] || prs?.['Party'] || '—';
  const mlaName = vs?.mla_name_en || mnAc?.['Candidate'] || 'Data not yet indexed';
  const mlaParty = vs?.party_short || mnAc?.['Party'] || '—';

  card.innerHTML = `
    <div class="two-reps-head">
      <div class="two-reps-title">My Two Representatives: ${acName} (${stateName || scope}) &amp; ${pcName} Lok Sabha</div>
      <button type="button" class="rep-box-btn" id="close-two-reps">Hide</button>
    </div>
    <div class="two-reps-grid">
      <div class="rep-box">
        <div class="rep-box-top">
          ${sansad?.photo_url ? `<img src="${sansad.photo_url}" alt="${mpName}" class="rep-box-photo" loading="lazy" />` : ''}
          <div>
            <div class="rep-box-role">Lok Sabha MP &middot; ${pcName}</div>
            <div class="rep-box-name">${mpName}</div>
            <div class="rep-box-sub">${mpParty}</div>
          </div>
        </div>
        <div class="rep-box-stats">
          <span>Attendance: <strong>${prs?.['Attendance %'] ? `${prs['Attendance %']}%` : '—'}</strong></span>
          <span>Questions: <strong>${prs?.['Questions Asked'] ?? '—'}</strong></span>
          <span>Assets: <strong>${mnLs?.['Assets Display'] || '—'}</strong></span>
        </div>
        <button type="button" class="rep-box-btn" id="open-tworep-mp">Open MP Profile &rarr;</button>
      </div>
      <div class="rep-box">
        <div class="rep-box-top">
          ${neva?.photo_url ? `<img src="${neva.photo_url}" alt="${mlaName}" class="rep-box-photo" loading="lazy" />` : ''}
          <div>
            <div class="rep-box-role">Vidhan Sabha MLA &middot; ${acName}</div>
            <div class="rep-box-name">${mlaName}</div>
            <div class="rep-box-sub">${mlaParty}</div>
          </div>
        </div>
        <div class="rep-box-stats">
          <span>Questions: <strong>${neva?.q_total_18 ?? '—'}</strong></span>
          <span>Notices: <strong>${neva?.notices_18 ?? '—'}</strong></span>
          <span>Assets: <strong>${mnAc?.['Assets Display'] || '—'}</strong></span>
        </div>
        ${(scope === 'UP' || scope === 'RAJ') ? `<button type="button" class="rep-box-btn" id="open-tworep-mla">Open MLA Profile &rarr;</button>` : ''}
      </div>
    </div>
  `;
  card.hidden = false;
  document.getElementById('close-two-reps')?.addEventListener('click', () => { card.hidden = true; });
  document.getElementById('open-tworep-mp')?.addEventListener('click', () => openProfileModal(sansad?.constituency || pcName, 'LS'));
  document.getElementById('open-tworep-mla')?.addEventListener('click', () => openProfileModal(vs?.ac_name_en || mnAc?.['Constituency'] || acName, scope));
}


function setupIssueHeatmap() {
  const btn = document.getElementById('load-heatmap-btn');
  const grid = document.getElementById('issue-heatmap-grid');
  const detail = document.getElementById('issue-heatmap-detail');
  if (!btn || !grid || !detail) return;

  const render = async () => {
    btn.disabled = true;
    btn.textContent = 'Loading 10,004 questions…';
    const qs = await loadNevaQuestions();
    const buckets = ISSUE_TOPICS.map(t => ({ ...t, rows: [], mlaCounts: {} }));
    for (const q of qs) {
      const hay = `${q.subject || ''} ${q.minister || ''}`.toLowerCase();
      for (const b of buckets) {
        if (b.keys.some(k => hay.includes(k))) {
          b.rows.push(q);
          const mKey = `${q.name_en || ''} (${q.constituency_hi || ''})`;
          b.mlaCounts[mKey] = (b.mlaCounts[mKey] || 0) + 1;
        }
      }
    }
    const maxCount = Math.max(1, ...buckets.map(b => b.rows.length));
    btn.hidden = true;
    grid.innerHTML = buckets.map(b => {
      const pct = Math.round((b.rows.length / maxCount) * 100);
      return `<button type="button" class="issue-tile" data-issue="${b.id}">
        <span class="issue-tile-name">${b.label}</span>
        <span class="issue-tile-count">${b.rows.length.toLocaleString('en-IN')} Qs</span>
        <span class="issue-tile-bar"><span class="issue-tile-fill" style="width:${pct}%"></span></span>
      </button>`;
    }).join('');

    grid.querySelectorAll('.issue-tile').forEach(tile => {
      tile.addEventListener('click', () => {
        grid.querySelectorAll('.issue-tile').forEach(t => t.classList.remove('is-active'));
        tile.classList.add('is-active');
        const b = buckets.find(x => x.id === tile.getAttribute('data-issue'));
        if (!b) return;
        const topMlas = Object.entries(b.mlaCounts).sort((x, y) => y[1] - x[1]).slice(0, 5);
        const samples = b.rows.slice(0, 5);
        detail.innerHTML = `
          <div><strong>${b.label}</strong> &middot; Top MLAs raising this issue: ${topMlas.map(([m, c]) => `${m} (<strong>${c}</strong>)`).join(', ')}</div>
          <div class="table-wrap"><table class="data-table"><thead><tr><th>MLA (Constituency)</th><th>Ministry</th><th>Subject</th><th>Date</th></tr></thead><tbody>
            ${samples.map(s => `<tr><td>${s.name_en || ''} (${s.constituency_hi || ''})</td><td>${s.minister || '—'}</td><td>${s.subject || ''}</td><td>${s.date || ''}</td></tr>`).join('')}
          </tbody></table></div>
        `;
        detail.hidden = false;
      });
    });
  };

  btn.addEventListener('click', render);
}

init();
