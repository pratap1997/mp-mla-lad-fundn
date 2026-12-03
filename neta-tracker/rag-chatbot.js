// Client-side Civic RAG Chatbot over Neta Tracker datasets (Sansad, PRS, MyNeta, UP NeVA, UP/Raj LAD)

import { seatRows } from './state-data.js';
import { expandTopicTokens } from './topics.js';

const GEMINI_KEY_STORAGE = 'nt_gemini_key';

/**
 * True only for a usable number. Entities are built from several datasets and a
 * field is `undefined` when its source row is missing entirely — `x !== null`
 * lets those through, and `Number.isNaN(undefined)` is false, so unguarded
 * checks both printed "undefined%" and floated data-less rows to the top of
 * every ranking (a bye-election winner ranked #1 "by attendance" with no
 * attendance record at all).
 */
function hasNum(v) {
  return v !== null && v !== undefined && v !== '' && !Number.isNaN(Number(v));
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function tokenize(q) {
  return (q || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 2 && !STOP_WORDS.has(w));
}

const STOP_WORDS = new Set([
  'the', 'is', 'are', 'was', 'were', 'what', 'who', 'which', 'where', 'when', 'how',
  'many', 'much', 'tell', 'me', 'about', 'show', 'give', 'find', 'list', 'all', 'for',
  'from', 'with', 'that', 'this', 'and', 'or', 'of', 'in', 'to', 'by', 'on', 'at', 'an',
  'has', 'have', 'had', 'did', 'does', 'do', 'any', 'can', 'you', 'please', 'data',
]);

function buildUnifiedEntities(data, normConst, num) {
  const entities = [];
  const { stateBundles, mynetaData, upVidhanData, nevaActiveness, sansadLsData, prsLsData, wikiBiosData } = data;
  const upFunds = stateBundles?.get('UP') || null;
  const wikiMap = {};
  (wikiBiosData || []).forEach(w => { wikiMap[`${w.scope}:${normConst(w.constituency)}`] = w; });

  // 1. Lok Sabha MPs (Sansad + PRS + MyNeta)
  const prsMap = {};
  (prsLsData || []).forEach(p => { prsMap[normConst(p['Constituency'])] = p; });
  const mnLsMap = {};
  (mynetaData.LS || []).forEach(m => { mnLsMap[normConst(m['Constituency'])] = m; });

  const seenLs = new Set();
  (sansadLsData || []).forEach(s => {
    const k = normConst(s.constituency);
    seenLs.add(k);
    const p = prsMap[k];
    const m = mnLsMap[k];
    const wk = wikiMap[`LS:${k}`];
    entities.push({
      scope: 'LS',
      constKey: s.constituency,
      name: s.name || m?.['Candidate'] || p?.['MP Name'] || s.constituency,
      house: 'Lok Sabha MP',
      constituency: s.constituency,
      stateOrDistrict: s.state || p?.['State'] || '',
      party: s.party_short || s.party_full || m?.['Party'] || p?.['Party'] || '',
      attendance: p ? parseFloat(p['Attendance %'] || '') : null,
      questions: p ? Number(p['Questions Asked'] || 0) : null,
      debates: p ? Number(p['Debates'] || 0) : null,
      bills: p ? Number(p['Private Member Bills'] || 0) : null,
      assetsInr: m ? Number(m['Assets (INR)'] || 0) : null,
      assetsDisp: m?.['Assets Display'] || '',
      cases: m ? Number(m['Criminal Cases'] || 0) : null,
      education: m?.['Education'] || s.education || '',
      profession: s.profession || '',
      phone: s.phone || '',
      email: s.email || '',
      terms: s.terms || '',
      wikiSummary: wk?.wiki_summary || '',
      text: `${s.name} ${s.constituency} ${s.state} ${s.party_short} ${s.party_full} ${s.profession} ${s.education} ${wk?.wiki_summary || ''} ${wk?.wiki_keywords || ''} lok sabha mp`.toLowerCase(),
    });
  });

  // Fallback for any MyNeta LS not in Sansad
  (mynetaData.LS || []).forEach(m => {
    const k = normConst(m['Constituency']);
    if (seenLs.has(k)) return;
    entities.push({
      scope: 'LS',
      constKey: m['Constituency'],
      name: m['Candidate'],
      house: 'Lok Sabha MP',
      constituency: m['Constituency'],
      stateOrDistrict: '',
      party: m['Party'] || '',
      assetsInr: Number(m['Assets (INR)'] || 0),
      assetsDisp: m['Assets Display'] || '',
      cases: Number(m['Criminal Cases'] || 0),
      education: m['Education'] || '',
      text: `${m['Candidate']} ${m['Constituency']} ${m['Party']} lok sabha mp`.toLowerCase(),
    });
  });

  // 2. UP MLAs (Vidhan Sabha + NeVA + MyNeta + LAD)
  const mnUpMap = {};
  (mynetaData.UP || []).forEach(m => { mnUpMap[normConst(m['Constituency'])] = m; });
  const nevaMap = {};
  (nevaActiveness || []).forEach(n => {
    if (n.constituency_hi) nevaMap[n.constituency_hi.trim()] = n;
    if (n.name_en) nevaMap[n.name_en.toLowerCase().trim()] = n;
  });


  (upVidhanData || []).forEach(u => {
    const k = normConst(u.ac_name_en);
    const m = mnUpMap[k];
    const wk = wikiMap[`UP:${k}`];
    const nv = nevaMap[(u.ac_name_hi || '').trim()] || nevaMap[(u.mla_name_en || '').toLowerCase().trim()];
    // Join on AC number, never on name substring (see lad-join.js).
    const ladRows = seatRows(upFunds, u.ac_name_en);
    const ladAlloc = ladRows.reduce((t, r) => t + r.allocated, 0);
    const ladSpent = ladRows.reduce((t, r) => t + (r.spent || 0), 0);
    entities.push({
      scope: 'UP',
      constKey: u.ac_name_en,
      name: `${u.mla_name_en} (${u.mla_name_hi})`,
      house: 'UP Vidhan Sabha MLA',
      constituency: u.ac_name_en,
      stateOrDistrict: `${u.district_en}, Uttar Pradesh`,
      party: u.party_short || u.party_en || m?.['Party'] || '',
      ladAlloc,
      ladSpent,
      questions: nv ? Number(nv.q_total_18 || 0) : null,
      notices: nv ? Number(nv.notices_18 || 0) : null,
      committees: nv ? Number(nv.committees_18 || 0) : null,
      assetsInr: m ? Number(m['Assets (INR)'] || 0) : null,
      assetsDisp: m?.['Assets Display'] || '',
      cases: m ? Number(m['Criminal Cases'] || 0) : null,
      education: m?.['Education'] || nv?.education || '',
      phone: nv?.phone || u.phone || '',
      email: nv?.email || u.email || '',
      wikiSummary: wk?.wiki_summary || '',
      text: `${u.mla_name_en} ${u.mla_name_hi} ${u.ac_name_en} ${u.ac_name_hi} ${u.district_en} ${u.party_short} ${u.party_en} ${wk?.wiki_summary || ''} ${wk?.wiki_keywords || ''} uttar pradesh mla vidhan sabha`.toLowerCase(),
    });
  });

  // 3. Rajasthan MLAs (MyNeta)
  (mynetaData.RAJ || []).forEach(m => {
    entities.push({
      scope: 'RAJ',
      constKey: m['Constituency'],
      name: m['Candidate'],
      house: 'Rajasthan Vidhan Sabha MLA',
      constituency: m['Constituency'],
      stateOrDistrict: 'Rajasthan',
      party: m['Party'] || '',
      assetsInr: Number(m['Assets (INR)'] || 0),
      assetsDisp: m['Assets Display'] || '',
      cases: Number(m['Criminal Cases'] || 0),
      education: m['Education'] || '',
      text: `${m['Candidate']} ${m['Constituency']} ${m['Party']} rajasthan mla vidhan sabha`.toLowerCase(),
    });
  });

  return entities;
}

function formatEntitySummary(e, fmt) {
  const parts = [`<strong>${esc(e.name)}</strong> (${esc(e.house)} &middot; ${esc(e.constituency)})`];
  const meta = [];
  if (e.party) meta.push(`Party: ${esc(e.party)}`);
  if (e.stateOrDistrict) meta.push(esc(e.stateOrDistrict));
  if (hasNum(e.ladAlloc) && e.ladAlloc > 0) {
    const pct = ((e.ladSpent / e.ladAlloc) * 100).toFixed(1);
    meta.push(`LAD Spent: ₹${fmt(e.ladSpent)}L / ₹${fmt(e.ladAlloc)}L (${pct}%)`);
  }
  if (hasNum(e.attendance)) meta.push(`Attendance: ${e.attendance}%`);
  if (hasNum(e.questions)) meta.push(`Questions: ${e.questions}`);
  if (hasNum(e.debates)) meta.push(`Debates: ${e.debates}`);
  if (hasNum(e.notices)) meta.push(`Notices: ${e.notices}`);
  if (e.assetsDisp) meta.push(`Assets: ${esc(e.assetsDisp)}`);
  if (hasNum(e.cases)) meta.push(`Criminal Cases: ${e.cases}`);
  if (e.education) meta.push(`Education: ${esc(e.education)}`);
  if (e.phone) meta.push(`Phone: ${esc(e.phone)}`);
  const bio = e.wikiSummary ? `<div class="rag-rec-meta">${esc(e.wikiSummary.slice(0, 240))}${e.wikiSummary.length > 240 ? '…' : ''}</div>` : '';
  return `${parts[0]}<div class="rag-rec-meta">${meta.join(' &middot; ')}</div>${bio}`;
}

async function synthesizeWithGemini(query, contextText, apiKey) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const prompt = `You are Neta Tracker's civic data assistant. Answer the user's question concisely and factually using ONLY the retrieved database records below. Never invent numbers or facts not present in the context. If the context does not contain the answer, say so clearly.\n\nRetrieved Context:\n${contextText}\n\nUser Question: ${query}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
  });
  if (!res.ok) throw new Error(`Gemini API ${res.status}`);
  const json = await res.json();
  return json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
}

async function answerQuery(query, ctx) {
  const { getData, normConst, num, fmt, loadNevaQuestions } = ctx;
  const data = getData();
  const entities = buildUnifiedEntities(data, normConst, num);
  const qLower = query.toLowerCase();
  const tokens = tokenize(query);

  const isTop = /\b(top|highest|most|maximum|max|richest|best|leading|largest)\b/.test(qLower);
  const isBottom = /\b(bottom|lowest|least|minimum|min|worst|poorest|zero)\b/.test(qLower);
  const isCount = /\b(how many|count|total|number of|average|avg|summary|overall)\b/.test(qLower);
  const wantsLS = /\b(mp|mps|lok sabha|loksabha|parliament|sansad|prs)\b/.test(qLower);
  const wantsUP = /\b(up|uttar pradesh|mla|mlas|vidhan sabha|neva|lad)\b/.test(qLower);
  const wantsRaj = /\b(rajasthan|raj|rdprwms)\b/.test(qLower);

  let pool = entities;
  if (wantsLS && !wantsUP && !wantsRaj) pool = entities.filter(e => e.scope === 'LS');
  else if (wantsUP && !wantsLS && !wantsRaj) pool = entities.filter(e => e.scope === 'UP');
  else if (wantsRaj && !wantsLS && !wantsUP) pool = entities.filter(e => e.scope === 'RAJ');

  // 1. Ranking / Extremes queries
  if (isTop || isBottom) {
    let ranked = [];
    let metricLabel = '';
    if (/\b(lad|fund|spend|spent|expenditure|utilisation|utilization|money)\b/.test(qLower)) {
      const withLad = entities.filter(e => e.scope === 'UP' && hasNum(e.ladAlloc) && e.ladAlloc > 0);
      if (/\b(utilisation|utilization|percent|%)\b/.test(qLower)) {
        ranked = [...withLad].sort((a, b) => (a.ladSpent / a.ladAlloc) - (b.ladSpent / b.ladAlloc));
        metricLabel = 'LAD Fund Utilisation % (UP MLAs)';
      } else {
        ranked = [...withLad].sort((a, b) => a.ladSpent - b.ladSpent);
        metricLabel = 'LAD Fund Expenditure (UP MLAs)';
      }
    } else if (/\b(asset|assets|richest|wealth|poorest|property)\b/.test(qLower)) {
      ranked = pool.filter(e => hasNum(e.assetsInr)).sort((a, b) => a.assetsInr - b.assetsInr);
      metricLabel = 'Declared Assets';
    } else if (/\b(case|cases|criminal)\b/.test(qLower)) {
      ranked = pool.filter(e => hasNum(e.cases)).sort((a, b) => a.cases - b.cases);
      metricLabel = 'Declared Criminal Cases';
    } else if (/\b(attendance|present)\b/.test(qLower)) {
      ranked = entities.filter(e => e.scope === 'LS' && hasNum(e.attendance))
        .sort((a, b) => a.attendance - b.attendance);
      metricLabel = '18th Lok Sabha Attendance %';
    } else if (/\b(debate|debates)\b/.test(qLower)) {
      ranked = entities.filter(e => e.scope === 'LS' && hasNum(e.debates))
        .sort((a, b) => a.debates - b.debates);
      metricLabel = '18th Lok Sabha Debates';
    } else if (/\b(bill|bills)\b/.test(qLower)) {
      ranked = entities.filter(e => e.scope === 'LS' && hasNum(e.bills))
        .sort((a, b) => a.bills - b.bills);
      metricLabel = 'Private Member Bills';
    } else if (/\b(question|questions|active|activeness)\b/.test(qLower)) {
      ranked = pool.filter(e => hasNum(e.questions)).sort((a, b) => a.questions - b.questions);
      metricLabel = 'Questions Asked';
    }

    if (ranked.length) {
      if (isTop) ranked.reverse();
      const top5 = ranked.slice(0, 5);
      const html = `<p><strong>${isTop ? 'Top 5' : 'Bottom 5'} by ${esc(metricLabel)}:</strong></p>` +
        `<ul class="rag-list">${top5.map((e, i) => `<li><span class="rag-rank">#${i + 1}</span> ${formatEntitySummary(e, fmt)}</li>`).join('')}</ul>`;
      return { html, citeEntities: top5, rawContext: top5.map(e => JSON.stringify(e)).join('\n') };
    }
  }

  // 2. Assembly Questions topic search (UP NeVA 10,004 questions)
  const asksAboutQuestions = /\b(question|questions|asked|ministry|department|topic|subject|सवाल|प्रश्न)\b/.test(qLower) && !isCount && !isTop && !isBottom;
  if (asksAboutQuestions && tokens.length >= 1) {
    const topicTokens = tokens.filter(t => !['question', 'questions', 'asked', 'about', 'assembly', 'neva', 'up', 'mla', 'mlas', 'vidhan', 'sabha'].includes(t));
    if (topicTokens.length) {
      const qs = await loadNevaQuestions();
      // NeVA subjects are written in Hindi, so an English topic word is first
      // expanded to its Hindi equivalents ("roads" -> सड़क, मार्ग, पुल, ...).
      const { terms, topics } = expandTopicTokens(topicTokens);
      const scored = [];
      for (const qRow of qs) {
        const hay = `${qRow.subject || ''} ${qRow.minister || ''} ${qRow.name_en || ''} ${qRow.constituency_hi || ''}`.toLowerCase();
        let score = 0;
        for (const t of terms) {
          if (hay.includes(t)) score += 2;
        }
        if (score > 0) scored.push({ score, qRow });
      }
      scored.sort((a, b) => b.score - a.score);
      const hits = scored.slice(0, 5).map(s => s.qRow);
      if (hits.length) {
        const topicNote = topics.length ? ` on <strong>${esc(topics.join(', '))}</strong>` : '';
        const html = `<p>Found <strong>${scored.length.toLocaleString('en-IN')}</strong> matching questions${topicNote} in 18th UP Vidhan Sabha (showing top ${hits.length}):</p>` +
          `<ul class="rag-list">${hits.map(q => `<li><strong>${esc(q.subject)}</strong><div class="rag-rec-meta">${esc(q.name_en)} (${esc(q.constituency_hi)}) &middot; ${esc(q.minister || '—')} &middot; ${esc(q.q_type)} &middot; ${esc(q.date || '')}</div></li>`).join('')}</ul>`;
        return { html, citeEntities: [], rawContext: hits.map(h => JSON.stringify(h)).join('\n') };
      }
    }
  }

  // 3. Aggregate / Summary / Party-count queries
  if (isCount) {
    // Check if asking about a specific party
    const partyMatch = qLower.match(/\b(bjp|inc|congress|sp|samajwadi|tmc|dmk|bsp|aap|jdu|tdp|rjd|ss|ncp|bjd|cpi|cpm|independent)\b/);
    if (partyMatch) {
      const pKey = partyMatch[1];
      const matches = pool.filter(e => e.party.toLowerCase().includes(pKey));
      const byHouse = {};
      matches.forEach(m => { byHouse[m.house] = (byHouse[m.house] || 0) + 1; });
      const breakdown = Object.entries(byHouse).map(([h, c]) => `${esc(h)}: <strong>${c}</strong>`).join(' &middot; ');
      const sample = matches.slice(0, 4);
      const html = `<p>Found <strong>${matches.length}</strong> representatives matching party <strong>${esc(pKey.toUpperCase())}</strong>${breakdown ? ` (${breakdown})` : ''}.</p>` +
        (sample.length ? `<ul class="rag-list">${sample.map(e => `<li>${formatEntitySummary(e, fmt)}</li>`).join('')}</ul>` : '');
      return { html, citeEntities: sample, rawContext: `Party ${pKey}: ${matches.length} total. ${JSON.stringify(byHouse)}` };
    }

    // Overall dataset summary
    const lsCount = entities.filter(e => e.scope === 'LS').length;
    const upCount = entities.filter(e => e.scope === 'UP').length;
    const rajCount = entities.filter(e => e.scope === 'RAJ').length;
    const totAlloc = upFunds ? upFunds.totals.allocated : 0;
    const totSpent = upFunds ? (upFunds.totals.spent || 0) : 0;
    const avgAttRows = entities.filter(e => e.scope === 'LS' && hasNum(e.attendance));
    const avgAtt = avgAttRows.length ? (avgAttRows.reduce((s, e) => s + e.attendance, 0) / avgAttRows.length).toFixed(1) : '—';
    const rawContext = `LS MPs: ${lsCount}, UP MLAs: ${upCount}, Raj MLAs: ${rajCount}, UP LAD Allocated: ₹${(totAlloc / 100).toFixed(0)} Cr, Spent: ₹${(totSpent / 100).toFixed(0)} Cr, Avg LS Attendance: ${avgAtt}%`;
    const html = `<p><strong>Portal Data Summary:</strong></p><ul class="rag-list">
      <li><strong>18th Lok Sabha MPs:</strong> ${lsCount} profiles (Avg Attendance: ${avgAtt}%)</li>
      <li><strong>UP Vidhan Sabha MLAs:</strong> ${upCount} profiles (LAD Allocated: ₹${(totAlloc / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr &middot; Spent: ₹${(totSpent / 100).toLocaleString('en-IN', { maximumFractionDigits: 0 })} Cr)</li>
      <li><strong>Rajasthan MLAs:</strong> ${rajCount} profiles</li>
      <li><strong>UP Assembly Questions:</strong> 10,004 indexed questions (18th Assembly)</li>
    </ul>`;
    return { html, citeEntities: [], rawContext };
  }

  // 4. Entity / Constituency / Name Retrieval (BM25-style weighted token matching)
  const scored = [];
  for (const e of pool) {
    let score = 0;
    const nameL = (e.name || '').toLowerCase();
    const constL = (e.constituency || '').toLowerCase();
    if (constL && qLower.includes(constL)) score += 12;
    if (nameL && qLower.includes(nameL)) score += 15;
    for (const t of tokens) {
      if (constL.includes(t)) score += 5;
      else if (nameL.includes(t)) score += 5;
      else if (e.text.includes(t)) score += 1.5;
    }
    if (score >= 3) scored.push({ score, e });
  }
  scored.sort((a, b) => b.score - a.score);
  const topHits = scored.slice(0, 4).map(s => s.e);

  if (topHits.length) {
    const html = `<p>Found <strong>${topHits.length}</strong> matching record${topHits.length > 1 ? 's' : ''}:</p>` +
      `<ul class="rag-list">${topHits.map(e => `<li>${formatEntitySummary(e, fmt)}</li>`).join('')}</ul>`;
    return { html, citeEntities: topHits, rawContext: topHits.map(e => JSON.stringify(e)).join('\n') };
  }

  // Fallback: search UP NeVA questions if no entity matched
  if (tokens.length >= 1) {
    const qs = await loadNevaQuestions();
    const { terms: fbTerms } = expandTopicTokens(tokens);
    const qHits = [];
    for (const qRow of qs) {
      const hay = `${qRow.subject || ''} ${qRow.minister || ''}`.toLowerCase();
      if (fbTerms.some(t => hay.includes(t))) {
        qHits.push(qRow);
        if (qHits.length >= 4) break;
      }
    }
    if (qHits.length) {
      const html = `<p>Found matching 18th UP Assembly questions:</p><ul class="rag-list">${qHits.map(q => `<li><strong>${esc(q.subject)}</strong><div class="rag-rec-meta">${esc(q.name_en)} (${esc(q.constituency_hi)}) &middot; ${esc(q.minister || '—')}</div></li>`).join('')}</ul>`;
      return { html, citeEntities: [], rawContext: qHits.map(h => JSON.stringify(h)).join('\n') };
    }
  }

  return {
    html: `<p>No exact match found for "<strong>${esc(query)}</strong>". Try asking about a specific MP/MLA name, constituency (e.g. <em>Varanasi</em>, <em>Nakur</em>), party (e.g. <em>How many BJP MPs?</em>), ranking (e.g. <em>Top 5 MPs by attendance</em>), or Assembly question topic (e.g. <em>Questions asked about roads</em>).</p>`,
    citeEntities: [],
    rawContext: '',
  };
}

export function initRagChatbot(ctx) {
  const fab = document.getElementById('rag-fab');
  const drawer = document.getElementById('rag-drawer');
  const closeBtn = document.getElementById('rag-close');
  const form = document.getElementById('rag-form');
  const input = document.getElementById('rag-input');
  const messages = document.getElementById('rag-messages');
  const settingsBtn = document.getElementById('rag-settings-btn');
  const settingsPanel = document.getElementById('rag-settings');
  const keyInput = document.getElementById('rag-gemini-key');
  const saveKeyBtn = document.getElementById('rag-save-key');

  if (!fab || !drawer || !form || !input || !messages) return;

  if (keyInput) keyInput.value = localStorage.getItem(GEMINI_KEY_STORAGE) || '';

  const toggleDrawer = (open) => {
    const show = open ?? drawer.hidden;
    drawer.hidden = !show;
    fab.setAttribute('aria-expanded', String(show));
    if (show) input.focus();
  };

  fab.addEventListener('click', () => toggleDrawer(true));
  closeBtn?.addEventListener('click', () => toggleDrawer(false));

  settingsBtn?.addEventListener('click', () => {
    if (settingsPanel) settingsPanel.hidden = !settingsPanel.hidden;
  });

  saveKeyBtn?.addEventListener('click', () => {
    const val = (keyInput?.value || '').trim();
    if (val) localStorage.setItem(GEMINI_KEY_STORAGE, val);
    else localStorage.removeItem(GEMINI_KEY_STORAGE);
    if (settingsPanel) settingsPanel.hidden = true;
    appendMsg('bot', val ? '<p>Gemini API key saved locally. Answers will now use RAG + Gemini synthesis.</p>' : '<p>API key cleared. Using fast local RAG synthesis.</p>');
  });

  function appendMsg(role, html, citeEntities = []) {
    const div = document.createElement('div');
    div.className = `rag-msg rag-msg--${role}`;
    div.innerHTML = html;
    if (citeEntities.length) {
      const chips = document.createElement('div');
      chips.className = 'rag-cite-row';
      citeEntities.forEach(e => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'rag-cite-btn';
        b.textContent = `Open ${e.constituency} →`;
        b.addEventListener('click', () => ctx.openProfileModal(e.constKey, e.scope));
        chips.appendChild(b);
      });
      div.appendChild(chips);
    }
    messages.appendChild(div);
    messages.scrollTop = messages.scrollHeight;
    return div;
  }

  async function handleSend(text) {
    const q = text.trim();
    if (!q) return;
    appendMsg('user', `<p>${esc(q)}</p>`);
    const loadingEl = appendMsg('bot', '<p><span class="spinner"></span> Searching civic datasets…</p>');
    try {
      const res = await answerQuery(q, ctx);
      const apiKey = localStorage.getItem(GEMINI_KEY_STORAGE);
      if (apiKey && res.rawContext) {
        try {
          const llmText = await synthesizeWithGemini(q, res.rawContext, apiKey);
          if (llmText) {
            loadingEl.innerHTML = `<p>${esc(llmText).replace(/\n/g, '<br/>')}</p>`;
            if (res.citeEntities.length) {
              const chips = document.createElement('div');
              chips.className = 'rag-cite-row';
              res.citeEntities.forEach(e => {
                const b = document.createElement('button');
                b.type = 'button';
                b.className = 'rag-cite-btn';
                b.textContent = `Open ${e.constituency} →`;
                b.addEventListener('click', () => ctx.openProfileModal(e.constKey, e.scope));
                chips.appendChild(b);
              });
              loadingEl.appendChild(chips);
            }
            messages.scrollTop = messages.scrollHeight;
            return;
          }
        } catch (err) {
          console.warn('Gemini fallback to local RAG:', err);
        }
      }
      loadingEl.remove();
      appendMsg('bot', res.html, res.citeEntities);
    } catch (err) {
      loadingEl.innerHTML = `<p>Error searching data: ${esc(err.message)}</p>`;
    }
  }

  form.addEventListener('submit', e => {
    e.preventDefault();
    const q = input.value;
    input.value = '';
    handleSend(q);
  });

  drawer.querySelectorAll('.rag-chip').forEach(btn => {
    btn.addEventListener('click', () => handleSend(btn.textContent || ''));
  });
}
