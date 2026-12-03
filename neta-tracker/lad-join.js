// Join key between the UP MLA-LAD fund data and the Vidhan Sabha roster.
//
// The fund CSV identifies a legislator with one messy Hindi string, e.g.
//   "श्री अनिल कुमार(13 विo सo पुरकाजी	)"
// Matching that by substring is wrong: "श्री अनिल कुमार" is also a prefix of
// four other MLAs (Shikarpur, Mehdawal, Lahrpur, Purwa), so a substring join
// silently summed six constituencies' funds into one profile.
//
// Every Vidhan Sabha row carries its assembly-constituency (AC) number inside
// those parentheses, and the roster carries the same number as the "13-" prefix
// of ac_name_en / ac_name_hi. Verified over the full dataset: 403 distinct AC
// numbers, no number mapping to more than one name string, and every roster
// seat present. Vidhan Parishad (MLC) rows have no AC number by design.

/** AC number from a fund-CSV "MLA Name & Constituency" value, or null for MLCs. */
export function ladAcKey(raw) {
  const m = (raw || '').match(/\((\d+)\s*वि/);
  return m ? m[1] : null;
}

/** AC number from a roster value such as "13-Purqazi" or "13-पुरकाजी". */
export function acKeyFromEnglish(acName) {
  const m = (acName || '').match(/^\s*(\d+)\s*-/);
  return m ? m[1] : null;
}

/** Group fund rows by AC number: { [acNumber]: row[] }. */
export function buildLadIndex(rows) {
  const idx = {};
  for (const r of rows || []) {
    const k = ladAcKey(r['MLA Name & Constituency']);
    if (!k) continue;
    (idx[k] ||= []).push(r);
  }
  return idx;
}
