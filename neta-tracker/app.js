import Papa from 'papaparse';
import Chart from 'chart.js/auto';
import L from 'leaflet';
import { TRANSLATIONS } from './i18n.js';
import { normalizeDistrictKey } from './geo.js';
import { mountExplorer } from './explorer.jsx';
import { initRagChatbot } from './rag-chatbot.js';

const GITHUB_RAW = 'https://raw.githubusercontent.com/pratap1997/mp-mla-lad-fundn/main';
const DATA_SOURCES = {
  fund: `${GITHUB_RAW}/UP_MLA_LAD_Fund_YearWise.csv`,
  raj:  `${GITHUB_RAW}/Rajasthan_RDPRWMS/MLA_LAD_Rajasthan_YearWise.csv`,
};

let lang = localStorage.getItem('nt_lang') || 'en';
let allRows = [];
let filtered = [];
let rajData = [];
let page = 1;
const PAGE_SIZE = 50;

let pieUtilChart = null;
let pieHouseChart = null;
let yearChart = null;
let districtChart = null;
let leafletMap = null;
let mapLayerGroup = null;
let mpLayerGroup = null;
let showMpSeats = false;
let activeMapState = 'ALL';
let geoCache = { states: null, up: null, raj: null, mp: null, indiaLs: null, indiaAc: null };
let indiaMap = null;
let indiaLayerGroup = null;
let indiaHighlightLayer = null;
let indiaMapMode = 'LS';
let mynetaData = { UP: [], RAJ: [], LS: [] };
let upVidhanData = [];
let nevaActiveness = [];
let sansadLsData = [];
let prsLsData = [];
let wikiBiosData = [];
let socialLinksData = [];
let nevaQuestions = null;
let nevaQuestionsPromise = null;
let activeProfileScope = 'UP';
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
function populateDistricts(rows) {
  const sel = document.getElementById('district-filter');
  if (!sel) return;
  const dists = Array.from(new Set(rows.map(r => (r['Nodal District'] || '').trim()).filter(Boolean))).sort();
  dists.forEach(d => {
    const opt = document.createElement('option');
    opt.value = d;
    opt.textContent = d;
    sel.appendChild(opt);
  });
}

function applyFilters() {
  const q = (document.getElementById('mla-search')?.value || '').toLowerCase();
  const year = document.getElementById('year-filter')?.value || '';
  const house = document.getElementById('house-filter')?.value || '';
  const distFilter = document.getElementById('district-filter')?.value || '';

  filtered = allRows.filter(row => {
    const mlaName = (row['MLA Name & Constituency'] || '').toLowerCase();
    const dist = (row['Nodal District'] || '').trim();
    const rowYear = row['Year Label'] || row['Financial Year'] || '';
    const rowHouse = row['House'] || '';

    if (q && !mlaName.includes(q) && !dist.toLowerCase().includes(q)) return false;
    if (year && !rowYear.includes(year)) return false;
    if (house && !rowHouse.includes(house)) return false;
    if (distFilter && dist !== distFilter) return false;
    return true;
  });

  page = 1;
  renderTable();
  updateRankings();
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
  const slice = filtered.slice(start, start + PAGE_SIZE);

  tbody.innerHTML = slice.map((row, idx) => {
    const alloc = num(row['Allocated Funds (Lakhs)']);
    const sanc = num(row['Sanctioned Amount (Lakhs)']);
    const spent = num(row['Expenditure (Lakhs)']);
    const rem = num(row['Remaining Balance (Lakhs)']);
    const pct = alloc > 0 ? Math.min(100, (spent / alloc) * 100) : 0;
    const color = utilColor(pct);
    const house = row['House'] || '';
    const isVS = house.includes('Sabha');
    const year = row['Year Label'] || row['Financial Year'] || '';
    const name = mlaSplit(row['MLA Name & Constituency'] || '');
    const dist = row['Nodal District'] || '';

    return `<tr data-row-idx="${start + idx}">
      <td>
        <div class="mla-name">${name}</div>
        <div class="mla-area">${dist}</div>
      </td>
      <td><span class="house-badge ${isVS ? 'house-badge--vs' : 'house-badge--vp'}">${isVS ? 'Vidhan Sabha' : 'Vidhan Parishad'}</span></td>
      <td>${year}</td>
      <td>${dist}</td>
      <td class="num">₹${fmt(alloc)}</td>
      <td class="num">₹${fmt(sanc)}</td>
      <td class="num">₹${fmt(spent)}</td>
      <td class="num">₹${fmt(rem)}</td>
      <td class="num">
        <div class="util-bar-wrap">
          <div class="util-bar"><div class="util-bar-fill" style="width:${pct.toFixed(1)}%;background:${color}"></div></div>
          <span class="util-pct" style="color:${color}">${pct.toFixed(0)}%</span>
        </div>
      </td>
    </tr>`;
  }).join('');

  tbody.querySelectorAll('tr[data-row-idx]').forEach(tr => {
    tr.addEventListener('click', () => {
      const row = filtered[Number(tr.getAttribute('data-row-idx'))];
      if (row) openMlaModal(row);
    });
  });

  if (meta) {
    meta.textContent = `Showing ${start + 1}–${Math.min(start + PAGE_SIZE, filtered.length)} of ${filtered.length.toLocaleString()} records (click any row for MLA history)`;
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

function renderWholesomeModal({ titleText, vs, myneta, neva, sansad, prs, wiki, social, ladRows, fallbackDistrict, fallbackHouse }) {
  const modal = document.getElementById('mla-modal');
  const title = document.getElementById('modal-title');
  const body = document.getElementById('modal-body');
  if (!modal || !title || !body) return;

  const displayName = neva?.name_en
    ? `${neva.name_en} (${neva.name_hi || vs?.mla_name_hi || ''})`
    : (vs ? `${vs.mla_name_en} (${vs.mla_name_hi})` : (sansad?.name || myneta?.['Candidate'] || prs?.['MP Name'] || titleText));
  title.textContent = displayName;

  const district = fallbackDistrict || vs?.district_en || sansad?.state || prs?.['State'] || '—';
  const party = vs?.party_short || vs?.party_en || neva?.party_hi || sansad?.party_short || sansad?.party_full || myneta?.['Party'] || prs?.['Party'] || '—';
  const constituency = vs ? `${vs.ac_name_en} (${vs.ac_name_hi})` : (sansad?.constituency || myneta?.['Constituency'] || neva?.constituency_hi || prs?.['Constituency'] || '—');
  const searchQuery = encodeURIComponent(`${neva?.name_en || vs?.mla_name_en || sansad?.name || myneta?.['Candidate'] || titleText} ${constituency} MLA MP`);
  const photoUrl = neva?.photo_url || sansad?.photo_url || '';

  const totAlloc = (ladRows || []).reduce((s, r) => s + num(r['Allocated Funds (Lakhs)']), 0);
  const totSpent = (ladRows || []).reduce((s, r) => s + num(r['Expenditure (Lakhs)']), 0);
  const utilPct = totAlloc > 0 ? `${((totSpent / totAlloc) * 100).toFixed(1)}%` : '—';
  const qTotal = neva ? Number(neva.q_total_18 || 0) : null;
  const nTotal = neva ? Number(neva.notices_18 || 0) : null;
  const cases = myneta ? Number(myneta['Criminal Cases'] || 0) : null;
  const socialUrl = (val, baseUrl) => {
    if (!val) return '';
    const v = val.trim();
    if (!v || v.toLowerCase() === 'nil' || v.toLowerCase() === 'na') return '';
    return /^https?:\/\//i.test(v) ? v : `${baseUrl}${v.replace(/^@/, '')}`;
  };
  const twUrl = socialUrl(social?.twitter || sansad?.twitter, 'https://x.com/');
  const fbUrl = socialUrl(social?.facebook || sansad?.facebook, 'https://facebook.com/');
  const igUrl = socialUrl(social?.instagram || sansad?.instagram, 'https://instagram.com/');
  const webUrl = socialUrl(social?.website, 'https://');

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
        <div class="profile-links">
          <a href="${twUrl || `https://x.com/search?q=${searchQuery}`}" target="_blank" rel="noopener noreferrer" class="profile-link-pill">X / Twitter &rarr;</a>
          <a href="${fbUrl || `https://www.facebook.com/search/top/?q=${searchQuery}`}" target="_blank" rel="noopener noreferrer" class="profile-link-pill">Facebook &rarr;</a>
          <a href="${igUrl || `https://www.google.com/search?q=${searchQuery}+instagram`}" target="_blank" rel="noopener noreferrer" class="profile-link-pill">Instagram &rarr;</a>
          ${webUrl ? `<a href="${webUrl}" target="_blank" rel="noopener noreferrer" class="profile-link-pill">Website &rarr;</a>` : ''}
          <a href="https://news.google.com/search?q=${searchQuery}" target="_blank" rel="noopener noreferrer" class="profile-link-pill">News &rarr;</a>
        </div>
      </div>
    </div>

    <div class="modal-snapshot">
      <div class="modal-snap-cell">
        <span class="modal-snap-val">${ladRows?.length ? `₹${fmt(totSpent)}L` : (sansad?.terms ? `${sansad.terms} Term(s)` : '—')}</span>
        <span class="modal-snap-lbl">${ladRows?.length ? `LAD Spent (${utilPct})` : 'Lok Sabha Terms'}</span>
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
                <td>${h['Year Label'] || h['Financial Year'] || ''}</td>
                <td class="num">₹${fmt(h['Allocated Funds (Lakhs)'])}</td>
                <td class="num">₹${fmt(h['Sanctioned Amount (Lakhs)'])}</td>
                <td class="num">₹${fmt(h['Expenditure (Lakhs)'])}</td>
                <td class="num">₹${fmt(h['Remaining Balance (Lakhs)'])}</td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
      ` : '<div style="color:var(--color-text-muted);padding:.75rem 0">Year-wise MLA-LAD fund table is available for UP Assembly MLAs and MLCs.</div>'}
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
  `;
  modal.hidden = false;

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
        labels: ladRows.map(h => h['Year Label'] || h['Financial Year'] || ''),
        datasets: [
          { label: 'Allocated (L)', data: ladRows.map(h => num(h['Allocated Funds (Lakhs)'])), backgroundColor: '#16428c' },
          { label: 'Spent (L)', data: ladRows.map(h => num(h['Expenditure (Lakhs)'])), backgroundColor: '#047857' },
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
                  <td style="white-space:nowrap">${q.date || q.year || '—'}</td>
                  <td><span class="q-badge ${cls}">${q.q_type}</span></td>
                  <td>${q.minister || '—'}</td>
                  <td>${q.subject || '—'}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      `;
    });
  }
}

function openMlaModal(row) {
  const rawName = row['MLA Name & Constituency'] || '';
  const ladRows = allRows.filter(r => r['MLA Name & Constituency'] === rawName);
  const myneta = findMyNetaMatch(rawName);
  const vs = findVidhanMatch(rawName, myneta);
  const neva = findNevaMatch(rawName, vs, myneta);
  renderWholesomeModal({
    titleText: mlaSplit(rawName),
    vs,
    myneta,
    neva,
    ladRows,
    fallbackDistrict: row['Nodal District'],
    fallbackHouse: row['House'],
  });
}

function setupModal() {
  const modal = document.getElementById('mla-modal');
  const close = () => { if (modal) modal.hidden = true; };
  document.getElementById('modal-close')?.addEventListener('click', close);
  document.getElementById('modal-backdrop')?.addEventListener('click', close);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
}

// ── Export Filtered CSV ─────────────────────────────────────
function exportFilteredCSV() {
  if (!filtered.length) return;
  const csv = Papa.unparse(filtered);
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'neta-tracker-filtered.csv';
  a.click();
  URL.revokeObjectURL(url);
}

// ── Rankings ────────────────────────────────────────────────
function updateRankings() {
  const byMLA = {};
  filtered.forEach(row => {
    const name = mlaSplit(row['MLA Name & Constituency'] || '');
    if (!name) return;
    if (!byMLA[name]) byMLA[name] = { name, dist: row['Nodal District'] || '', spent: 0, alloc: 0 };
    byMLA[name].spent += num(row['Expenditure (Lakhs)']);
    byMLA[name].alloc += num(row['Allocated Funds (Lakhs)']);
  });

  const arr = Object.values(byMLA).filter(m => m.alloc > 0);
  arr.forEach(m => { m.pct = (m.spent / m.alloc) * 100; });

  const topSpenders = [...arr].sort((a, b) => b.spent - a.spent).slice(0, 10);
  const lowUtil = [...arr].sort((a, b) => a.pct - b.pct).slice(0, 10);

  const renderList = (elId, items, valFn, cls) => {
    const el = document.getElementById(elId);
    if (!el) return;
    el.innerHTML = items.map((m, i) => `
      <div class="rank-item" data-mla-name="${m.name.replace(/"/g, '&quot;')}">
        <span class="rank-num">${i + 1}</span>
        <div class="rank-info">
          <div class="rank-name">${m.name}</div>
          <div class="rank-sub">${m.dist}</div>
        </div>
        <span class="rank-val ${cls}">${valFn(m)}</span>
      </div>`).join('');
    el.querySelectorAll('.rank-item[data-mla-name]').forEach(item => {
      item.addEventListener('click', () => {
        const nm = item.getAttribute('data-mla-name');
        const row = allRows.find(r => mlaSplit(r['MLA Name & Constituency'] || '') === nm);
        if (row) openMlaModal(row);
      });
    });
  };

  renderList('top-spenders', topSpenders, m => `₹${fmt(m.spent)}L`, 'rank-val--green');
  renderList('low-spenders', lowUtil, m => `${m.pct.toFixed(1)}%`, 'rank-val--red');
}

// ── Chart.js (Pie + House Doughnut + Year Bar + District Bar) ─
function renderCharts(rows) {
  if (!rows.length) return;

  const totalSpent = rows.reduce((s, r) => s + num(r['Expenditure (Lakhs)']), 0) / 100;
  const totalRem = rows.reduce((s, r) => s + Math.max(0, num(r['Remaining Balance (Lakhs)'])), 0) / 100;

  pieUtilChart?.destroy();
  const pieEl = document.getElementById('pie-util-chart');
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

  const vsAlloc = rows.filter(r => (r['House'] || '').includes('Sabha')).reduce((s, r) => s + num(r['Allocated Funds (Lakhs)']), 0) / 100;
  const vpAlloc = rows.filter(r => (r['House'] || '').includes('Parishad')).reduce((s, r) => s + num(r['Allocated Funds (Lakhs)']), 0) / 100;

  pieHouseChart?.destroy();
  const houseEl = document.getElementById('pie-house-chart');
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

  const years = ['2023-24', '2024-25', '2025-26', '2026-27'];
  const allocY = [], sancY = [], spentY = [];
  years.forEach(yr => {
    const sub = rows.filter(r => (r['Year Label'] || '').includes(yr));
    allocY.push((sub.reduce((s, r) => s + num(r['Allocated Funds (Lakhs)']), 0) / 100).toFixed(1));
    sancY.push((sub.reduce((s, r) => s + num(r['Sanctioned Amount (Lakhs)']), 0) / 100).toFixed(1));
    spentY.push((sub.reduce((s, r) => s + num(r['Expenditure (Lakhs)']), 0) / 100).toFixed(1));
  });

  yearChart?.destroy();
  const yearEl = document.getElementById('year-chart');
  if (yearEl) {
    yearChart = new Chart(yearEl, {
      type: 'bar',
      data: {
        labels: years,
        datasets: [
          { label: 'Allocated (Cr)', data: allocY, backgroundColor: '#1a4fa0' },
          { label: 'Sanctioned (Cr)', data: sancY, backgroundColor: '#d97706' },
          { label: 'Expenditure (Cr)', data: spentY, backgroundColor: '#059669' },
        ],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } },
    });
  }

  const distMap = {};
  rows.forEach(r => {
    const d = (r['Nodal District'] || '').trim();
    if (!d) return;
    distMap[d] = (distMap[d] || 0) + num(r['Expenditure (Lakhs)']) / 100;
  });
  const top10 = Object.entries(distMap).sort((a, b) => b[1] - a[1]).slice(0, 10);

  districtChart?.destroy();
  const distEl = document.getElementById('district-chart');
  if (distEl) {
    districtChart = new Chart(distEl, {
      type: 'bar',
      data: {
        labels: top10.map(d => d[0]),
        datasets: [{ label: 'Expenditure (Cr)', data: top10.map(d => d[1].toFixed(1)), backgroundColor: '#2563eb' }],
      },
      options: { indexAxis: 'y', responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } },
    });
  }
}

// ── OpenStreetMap + DataMeet / Indian Shapefiles Choropleth ─
function initMap() {
  const el = document.getElementById('district-map');
  if (!el || leafletMap) return;
  leafletMap = L.map(el).setView([26.9, 77.5], 6);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors | Boundaries: DataMeet / Indian Shapefiles',
    maxZoom: 13,
  }).addTo(leafletMap);
  mapLayerGroup = L.layerGroup().addTo(leafletMap);
  mpLayerGroup = L.layerGroup().addTo(leafletMap);
}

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

async function updateMap() {
  if (!leafletMap || !mapLayerGroup) return;
  mapLayerGroup.clearLayers();

  const agg = {};
  allRows.forEach(r => {
    const raw = (r['Nodal District'] || '').trim();
    const k = normalizeDistrictKey(raw);
    if (!k) return;
    if (!agg[k]) agg[k] = { name: raw, state: 'Uttar Pradesh', alloc: 0, spent: 0 };
    agg[k].alloc += num(r['Allocated Funds (Lakhs)']);
    agg[k].spent += num(r['Expenditure (Lakhs)']);
  });
  rajData.forEach(r => {
    const raw = (r['district_filter'] || '').trim();
    if (!raw || raw.toLowerCase() === 'all') return;
    const k = normalizeDistrictKey(raw);
    if (!k) return;
    if (!agg[k]) agg[k] = { name: raw, state: 'Rajasthan', alloc: 0, spent: 0 };
    agg[k].alloc += num(r['available_funds_lacs']);
    agg[k].spent += num(r['financial_sanction_lacs']);
  });

  const base = import.meta.env.BASE_URL || '/';
  const [statesGeo, upGeo, rajGeo] = await Promise.all([
    fetchGeo('states', `${base}geo/india_states.geojson`),
    activeMapState === 'ALL' || activeMapState === 'UP' ? fetchGeo('up', `${base}geo/up_districts.geojson`) : null,
    activeMapState === 'ALL' || activeMapState === 'RAJ' ? fetchGeo('raj', `${base}geo/raj_districts.geojson`) : null,
  ]);

  if (statesGeo) {
    L.geoJSON(statesGeo, {
      style: { color: '#475569', weight: 1, fillOpacity: 0 },
      interactive: false,
    }).addTo(mapLayerGroup);
  }

  const renderDistrictLayer = (geo, stateLabel) => {
    if (!geo) return;
    L.geoJSON(geo, {
      style: feat => {
        const dt = feat.properties?.dtname || '';
        const rec = agg[normalizeDistrictKey(dt)];
        const pct = rec && rec.alloc > 0 ? Math.min(100, (rec.spent / rec.alloc) * 100) : null;
        const fill = pct === null ? '#94a3b8' : utilColor(pct);
        return { color: '#ffffff', weight: 1, fillColor: fill, fillOpacity: pct === null ? 0.25 : 0.65 };
      },
      onEachFeature: (feat, layer) => {
        const dt = feat.properties?.dtname || 'District';
        const rec = agg[normalizeDistrictKey(dt)];
        const pct = rec && rec.alloc > 0 ? Math.min(100, (rec.spent / rec.alloc) * 100) : null;
        const html = rec
          ? `<strong>${dt}</strong> (${stateLabel})<br/>Allocated: ₹${(rec.alloc / 100).toFixed(1)} Cr<br/>Spent/Sanctioned: ₹${(rec.spent / 100).toFixed(1)} Cr<br/>Utilisation: ${pct.toFixed(1)}%`
          : `<strong>${dt}</strong> (${stateLabel})<br/>No district-level records in filter`;
        layer.bindPopup(html);
        layer.on('mouseover', () => layer.setStyle({ weight: 2, color: '#0f172a', fillOpacity: 0.82 }));
        layer.on('mouseout', () => layer.setStyle({ weight: 1, color: '#ffffff', fillOpacity: pct === null ? 0.25 : 0.65 }));
      },
    }).addTo(mapLayerGroup);
  };

  renderDistrictLayer(upGeo, 'Uttar Pradesh');
  renderDistrictLayer(rajGeo, 'Rajasthan');
}

async function toggleMpLayer() {
  if (!mpLayerGroup) return;
  mpLayerGroup.clearLayers();
  if (!showMpSeats) return;
  const mpGeo = await fetchGeo('mp', 'https://raw.githubusercontent.com/shijithpk/2024_maps_supplement/main/india_ls_seats_543.geojson');
  if (!mpGeo) return;
  L.geoJSON(mpGeo, {
    style: { color: '#1a4fa0', weight: 1.2, fillColor: '#1a4fa0', fillOpacity: 0.08 },
    onEachFeature: (feat, layer) => {
      const p = feat.properties || {};
      const name = p.PC_NAME || p.pc_name || p.name || 'Lok Sabha Seat';
      const st = p.ST_NAME || p.st_name || '';
      layer.bindPopup(`<strong>${name}</strong>${st ? ` (${st})` : ''}<br/>2024 Lok Sabha Constituency`);
    },
  }).addTo(mpLayerGroup);
}

// ── Graphify Relational Tree ────────────────────────────────
function renderGraphifyTree(rows) {
  const container = document.getElementById('graphify-tree');
  if (!container || !rows.length) return;

  const byHouse = {};
  rows.forEach(r => {
    const h = r['House'] || 'Other';
    const d = (r['Nodal District'] || 'Unknown').trim();
    if (!byHouse[h]) byHouse[h] = { alloc: 0, spent: 0, districts: {} };
    byHouse[h].alloc += num(r['Allocated Funds (Lakhs)']) / 100;
    byHouse[h].spent += num(r['Expenditure (Lakhs)']) / 100;
    if (!byHouse[h].districts[d]) byHouse[h].districts[d] = { alloc: 0, spent: 0, count: 0 };
    byHouse[h].districts[d].alloc += num(r['Allocated Funds (Lakhs)']) / 100;
    byHouse[h].districts[d].spent += num(r['Expenditure (Lakhs)']) / 100;
    byHouse[h].districts[d].count += 1;
  });

  container.innerHTML = Object.entries(byHouse).map(([house, hData]) => {
    const topDists = Object.entries(hData.districts).sort((a, b) => b[1].spent - a[1].spent).slice(0, 12);
    return `<details class="graphify-node" open>
      <summary><span>Uttar Pradesh &rarr; ${house}</span><span>Allocated ₹${hData.alloc.toFixed(0)} Cr | Spent ₹${hData.spent.toFixed(0)} Cr</span></summary>
      <div class="graphify-children">
        ${topDists.map(([dName, dd]) => `
          <div class="graphify-leaf">
            <span>${dName} (${dd.count} records)</span>
            <span>Allocated ₹${dd.alloc.toFixed(1)} Cr &bull; Spent ₹${dd.spent.toFixed(1)} Cr</span>
          </div>`).join('')}
      </div>
    </details>`;
  }).join('');
}

// ── Rajasthan RDPRWMS Cards ─────────────────────────────────
function renderRajData(rows) {
  const grid = document.getElementById('raj-grid');
  if (!grid) return;
  if (!rows.length) {
    grid.innerHTML = '<p class="loading-placeholder">Rajasthan data unavailable.</p>';
    return;
  }

  const schemes = {};
  rows.forEach(r => {
    const sc = (r['scheme_name'] || 'MLA-LAD').trim();
    if (!schemes[sc]) schemes[sc] = { avail: 0, sanc: 0, years: new Set(), works: 0 };
    schemes[sc].avail += num(r['available_funds_lacs']);
    schemes[sc].sanc += num(r['financial_sanction_lacs']);
    if (r['financial_year']) schemes[sc].years.add(r['financial_year']);
    schemes[sc].works += parseInt(r['no_completed'] || 0, 10) || 0;
  });

  grid.innerHTML = Object.entries(schemes).map(([sc, d]) => `
    <div class="raj-card">
      <div class="raj-scheme">${sc}</div>
      <div class="raj-amount">₹${fmt(d.sanc / 100)} Cr</div>
      <div class="raj-meta">${d.years.size} years | ${d.works.toLocaleString('en-IN')} completed works</div>
    </div>`).join('');
}

// ── Bootstrap ───────────────────────────────────────────────
async function init() {
  applyLanguage(lang);
  setupModal();
  initIndiaMap();
  initMap();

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
  document.querySelectorAll('.map-btn[data-map-state]').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.map-btn[data-map-state]').forEach(b => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      activeMapState = btn.getAttribute('data-map-state') || 'ALL';
      updateMap();
    });
  });
  document.getElementById('toggle-mp-layer')?.addEventListener('click', e => {
    showMpSeats = !showMpSeats;
    e.currentTarget.classList.toggle('is-active', showMpSeats);
    toggleMpLayer();
  });

  const base = import.meta.env.BASE_URL || '/';
  const [fundRows, rajRows, upMyNeta, rajMyNeta, lsMyNeta, upVS, nevaRows, sansadRows, prsRows, wikiRows, socialRows] = await Promise.all([
    fetchCSV(DATA_SOURCES.fund),
    fetchCSV(DATA_SOURCES.raj),
    fetchCSV(`${base}data/MyNeta_UP_2022.csv`),
    fetchCSV(`${base}data/MyNeta_Rajasthan_2023.csv`),
    fetchCSV(`${base}data/MyNeta_LokSabha_2024.csv`),
    fetchCSV(`${base}data/UP_VidhanSabha_18_MLAs.csv`),
    fetchCSV(`${base}data/UP_NeVA_Member_Activeness.csv`),
    fetchCSV(`${base}data/Sansad_LokSabha_18_MPs.csv`),
    fetchCSV(`${base}data/PRS_LokSabha_18_Activeness.csv`),
    fetchCSV(`${base}data/Wikipedia_Neta_Bios.csv`),
    fetchCSV(`${base}data/Neta_Social_Links.csv`),
  ]);
  mynetaData = { UP: upMyNeta, RAJ: rajMyNeta, LS: lsMyNeta };
  upVidhanData = upVS;
  nevaActiveness = nevaRows;
  sansadLsData = sansadRows;
  prsLsData = prsRows;
  wikiBiosData = wikiRows;
  socialLinksData = socialRows;
  populateProfileDropdown();
  renderProfiles();
  renderActivenessSection();
  updateIndiaMap();
  setupHomeUnifiedSearch();
  initRagChatbot({
    getData: () => ({ allRows, rajData, mynetaData, upVidhanData, nevaActiveness, sansadLsData, prsLsData, wikiBiosData }),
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
      activeProfileScope = btn.getAttribute('data-profile-scope') || 'UP';
      populateProfileDropdown();
      renderProfiles();
    });
  });
  document.getElementById('constituency-dropdown')?.addEventListener('change', e => {
    renderUnifiedCard(e.target.value);
  });
  document.getElementById('profile-search')?.addEventListener('input', debounce(renderProfiles, 200));

  if (fundRows.length) {
    allRows = fundRows;
    filtered = [...allRows];
    populateDistricts(allRows);
    renderTable();
    updateRankings();
    renderCharts(allRows);
    renderGraphifyTree(allRows);
  }

  if (rajRows.length) {
    rajData = rajRows;
    renderRajData(rajRows);
  }

  updateMap();

  const normalizedRecords = [
    ...allRows.map(r => ({
      state: 'Uttar Pradesh',
      year: r['Year Label'] || r['Financial Year'] || '',
      house: r['House'] || '',
      district: r['Nodal District'] || '',
      allocated: num(r['Allocated Funds (Lakhs)']),
      sanctioned: num(r['Sanctioned Amount (Lakhs)']),
      spent: num(r['Expenditure (Lakhs)']),
      remaining: num(r['Remaining Balance (Lakhs)']),
    })),
    ...rajData.map(r => ({
      state: 'Rajasthan',
      year: r['financial_year'] || '',
      house: r['scheme_name'] || 'MLA-LAD',
      district: r['district_filter'] || r['constituency'] || '',
      allocated: num(r['available_funds_lacs']),
      sanctioned: num(r['financial_sanction_lacs']),
      spent: num(r['financial_sanction_lacs']),
      remaining: num(r['remaining_amount_lacs']),
    })),
  ];
  mountExplorer(document.getElementById('bi-explorer-root'), normalizedRecords, nevaActiveness);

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

  document.getElementById('advanced-drawer')?.addEventListener('toggle', e => {
    if (e.currentTarget.open) setTimeout(() => window.dispatchEvent(new Event('resize')), 60);
  });

  document.getElementById('mla-search')?.addEventListener('input', debounce(applyFilters, 220));
  document.getElementById('district-filter')?.addEventListener('change', applyFilters);
  document.getElementById('year-filter')?.addEventListener('change', applyFilters);
  document.getElementById('house-filter')?.addEventListener('change', applyFilters);
}

function populateProfileDropdown() {
  const sel = document.getElementById('constituency-dropdown');
  const card = document.getElementById('unified-neta-card');
  if (!sel) return;
  if (card) card.hidden = true;
  const rows = activeProfileScope === 'UP' && upVidhanData.length
    ? upVidhanData.map(u => ({ key: u.ac_name_en || u.mla_name_en, label: `${u.ac_name_en} — ${u.mla_name_en} (${u.party_short || u.party_en})` }))
    : (mynetaData[activeProfileScope] || []).map(m => ({ key: m['Constituency'], label: `${m['Constituency']} — ${m['Candidate']} (${m['Party']})` }));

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
  const ladRows = activeProfileScope === 'UP'
    ? allRows.filter(r => {
        const txt = (r['MLA Name & Constituency'] || '').toLowerCase();
        return (vs && vs.ac_name_hi && txt.includes(vs.ac_name_hi.toLowerCase()))
          || (vs && vs.mla_name_hi && txt.includes(vs.mla_name_hi.replace(/^श्री\s+|^श्रीमती\s+|^डॉ\.\s+/, '').trim().toLowerCase()));
      })
    : [];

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

function openProfileModal(constKey, scope) {
  const norm = normConst;
  const target = norm(constKey);
  const vs = scope === 'UP' ? upVidhanData.find(u => norm(u.ac_name_en) === target) : null;
  const mn = (mynetaData[scope] || []).find(m => norm(m['Constituency']) === target);
  const neva = scope === 'UP' ? findNevaMatch(constKey, vs, mn) : null;
  const sansad = scope === 'LS' ? sansadLsData.find(s => norm(s.constituency) === target) : null;
  const prs = scope === 'LS' ? prsLsData.find(p => norm(p['Constituency']) === target) : null;
  const wiki = wikiBiosData.find(w => w.scope === scope && norm(w.constituency) === target) || null;
  const social = socialLinksData.find(s => s.scope === scope && norm(s.constituency) === target) || null;
  const ladRows = scope === 'UP'
    ? allRows.filter(r => {
        const txt = (r['MLA Name & Constituency'] || '').toLowerCase();
        return (vs && vs.ac_name_hi && txt.includes(vs.ac_name_hi.toLowerCase()))
          || (vs && vs.mla_name_hi && txt.includes(vs.mla_name_hi.replace(/^श्री\s+|^श्रीमती\s+|^डॉ\.\s+/, '').trim().toLowerCase()));
      })
    : [];

  renderWholesomeModal({
    titleText: constKey,
    vs,
    myneta: mn,
    neva,
    sansad,
    prs,
    wiki,
    social,
    ladRows,
    fallbackDistrict: vs?.district_en || sansad?.state || prs?.['State'] || '',
    fallbackHouse: scope === 'LS' ? 'Lok Sabha' : 'Vidhan Sabha',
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
    : (mynetaData[activeProfileScope] || []);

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
    const vs = activeProfileScope === 'UP' ? upVidhanData.find(u => norm(u.ac_name_en) === norm(r['Constituency'])) : null;
    const constAttr = (r['Constituency'] || '').replace(/"/g, '&quot;');
    return `<tr data-const="${constAttr}" data-scope="${activeProfileScope}">
      <td>
        <div class="mla-name">${r['Candidate'] || ''}</div>
        ${vs ? `<div class="mla-area">${vs.mla_name_hi} &bull; ${vs.district_en}</div>` : (r._sub ? `<div class="mla-area">${r._sub}</div>` : '')}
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

  if (meta) meta.textContent = `Showing ${slice.length} of ${rows.length} profiles (${activeProfileScope}) — click any row for full wholesome profile`;
}

function renderActivenessSection() {
  if (!nevaActiveness.length) return;
  const kpiEl = document.getElementById('activeness-kpis');

  let totQ = 0, totStarred = 0, totUnstarred = 0, totShort = 0, totNotices = 0, activeMlas = 0;
  const yearTotals = {};
  nevaActiveness.forEach(n => {
    const q = parseInt(n.q_total_18 || 0, 10) || 0;
    totQ += q;
    totStarred += parseInt(n.q_starred_18 || 0, 10) || 0;
    totUnstarred += parseInt(n.q_unstarred_18 || 0, 10) || 0;
    totShort += parseInt(n.q_short_18 || 0, 10) || 0;
    totNotices += parseInt(n.notices_18 || 0, 10) || 0;
    if (q > 0) activeMlas += 1;
    if (n.q_by_year_json) {
      try {
        const yObj = JSON.parse(n.q_by_year_json);
        Object.entries(yObj).forEach(([yr, cnt]) => {
          if (yr !== 'Unknown') yearTotals[yr] = (yearTotals[yr] || 0) + (Number(cnt) || 0);
        });
      } catch {}
    }
  });

  if (kpiEl) {
    kpiEl.innerHTML = `
      <div class="kpi-chip"><div class="kpi-chip-val">${totQ.toLocaleString('en-IN')}</div><div class="kpi-chip-lbl">Total Questions (18th VS)</div></div>
      <div class="kpi-chip"><div class="kpi-chip-val">${totStarred.toLocaleString('en-IN')}</div><div class="kpi-chip-lbl">Starred (तारांकित)</div></div>
      <div class="kpi-chip"><div class="kpi-chip-val">${totUnstarred.toLocaleString('en-IN')}</div><div class="kpi-chip-lbl">Unstarred (अतारांकित)</div></div>
      <div class="kpi-chip"><div class="kpi-chip-val">${totShort.toLocaleString('en-IN')}</div><div class="kpi-chip-lbl">Short Notice</div></div>
      <div class="kpi-chip"><div class="kpi-chip-val">${totNotices.toLocaleString('en-IN')}</div><div class="kpi-chip-lbl">Notices Raised</div></div>
      <div class="kpi-chip"><div class="kpi-chip-val">${activeMlas} / ${nevaActiveness.length}</div><div class="kpi-chip-lbl">MLAs Asking Questions</div></div>
    `;
  }

  const years = Object.keys(yearTotals).sort();
  nevaYearChart?.destroy();
  const yrEl = document.getElementById('neva-year-chart');
  if (yrEl && years.length) {
    nevaYearChart = new Chart(yrEl, {
      type: 'bar',
      data: {
        labels: years,
        datasets: [{ label: 'Questions Asked', data: years.map(y => yearTotals[y]), backgroundColor: '#1a4fa0' }],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } } },
    });
  }

  nevaTypeChart?.destroy();
  const typeEl = document.getElementById('neva-type-chart');
  if (typeEl) {
    nevaTypeChart = new Chart(typeEl, {
      type: 'doughnut',
      data: {
        labels: ['Unstarred (अतारांकित)', 'Starred (तारांकित)', 'Short Notice (अल्पसूचित)'],
        datasets: [{ data: [totUnstarred, totStarred, totShort], backgroundColor: ['#2563eb', '#e8650a', '#059669'] }],
      },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom' } } },
    });
  }

  const top15 = [...nevaActiveness]
    .sort((a, b) => (parseInt(b.q_total_18 || 0, 10) || 0) - (parseInt(a.q_total_18 || 0, 10) || 0))
    .slice(0, 15);
  nevaTopChart?.destroy();
  const topEl = document.getElementById('neva-top-chart');
  if (topEl && top15.length) {
    nevaTopChart = new Chart(topEl, {
      type: 'bar',
      data: {
        labels: top15.map(m => `${m.name_en} (${m.constituency_hi})`),
        datasets: [
          { label: 'Unstarred', data: top15.map(m => parseInt(m.q_unstarred_18 || 0, 10) || 0), backgroundColor: '#2563eb' },
          { label: 'Starred', data: top15.map(m => parseInt(m.q_starred_18 || 0, 10) || 0), backgroundColor: '#e8650a' },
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
          if (!m) return;
          const vs = upVidhanData.find(u => (u.ac_name_hi || '').trim() === (m.constituency_hi || '').trim());
          const mn = (mynetaData.UP || []).find(x => (x['Candidate'] || '').toLowerCase().trim() === (m.name_en || '').toLowerCase().trim());
          const ladRows = allRows.filter(r => {
            const txt = (r['MLA Name & Constituency'] || '').toLowerCase();
            return m.constituency_hi && txt.includes(m.constituency_hi.toLowerCase());
          });
          renderWholesomeModal({
            titleText: m.name_en,
            vs,
            myneta: mn,
            neva: m,
            ladRows,
            fallbackDistrict: vs?.district_en || '',
            fallbackHouse: 'Vidhan Sabha',
          });
        },
      },
    });
  }
}

// ── Homepage India Constituency Map (Lok Sabha & Vidhan Sabha) ─
const CONST_ALIASES = {
  gauhati: 'guwahati',
  pondicherry: 'puducherry',
  andamanandnicobar: 'andamanandnicobarislands',
};
function normConst(s) {
  const k = (s || '')
    .toLowerCase()
    .replace(/^\d+[-\s]*/, '')
    .replace(/\s*\(sc\)|\s*\(st\)|\s*\(ex [^)]+\)/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '');
  return CONST_ALIASES[k] || k;
}

function initIndiaMap() {
  const el = document.getElementById('india-constituency-map');
  if (!el || indiaMap) return;
  indiaMap = L.map(el).setView([22.8, 79.5], 5);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors | Boundaries: DataMeet &amp; 2024 Maps Supplement',
    maxZoom: 13,
  }).addTo(indiaMap);
  indiaLayerGroup = L.layerGroup().addTo(indiaMap);
  indiaHighlightLayer = L.layerGroup().addTo(indiaMap);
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

    L.geoJSON(lsGeo, {
      style: feat => {
        const mp = lsLookup[normConst(feat.properties?.ls_name)];
        return {
          color: '#ffffff',
          weight: 0.8,
          fillColor: mp ? '#1a4fa0' : '#94a3b8',
          fillOpacity: mp ? 0.55 : 0.25,
        };
      },
      onEachFeature: (feat, layer) => {
        const p = feat.properties || {};
        const mp = lsLookup[normConst(p.ls_name)];
        const tip = mp
          ? `<strong>${p.ls_name}</strong> (${p.state})<br/>MP: <strong>${mp.name}</strong> (${mp.party || '—'})${mp.att ? `<br/>Attendance: ${mp.att}% | Questions: ${mp.q ?? 0}` : ''}${mp.assets ? `<br/>Assets: ${mp.assets}` : ''}<br/><em>Click for full profile</em>`
          : `<strong>${p.ls_name}</strong> (${p.state})<br/>Lok Sabha Constituency`;
        layer.bindTooltip(tip, { sticky: true });
        layer.on('mouseover', () => layer.setStyle({ weight: 2, color: '#e8650a', fillOpacity: 0.8 }));
        layer.on('mouseout', () => layer.setStyle({ weight: 0.8, color: '#ffffff', fillOpacity: mp ? 0.55 : 0.25 }));
        layer.on('click', () => {
          openProfileModal(mp ? mp.constKey : p.ls_name, 'LS');
        });
      },
    }).addTo(indiaLayerGroup);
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

  L.geoJSON(acGeo, {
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

init();
