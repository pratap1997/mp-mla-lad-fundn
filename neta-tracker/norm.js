// Constituency-name normalisation, shared by the map, the search index, the
// state data layer and the RAG assistant. Keeping one implementation matters:
// these keys are what join MyNeta, the rosters, the fund data and the GeoJSON.

const CONST_ALIASES = {
  gauhati: 'guwahati',
  pondicherry: 'puducherry',
  andamanandnicobar: 'andamanandnicobarislands',
};

/** "13-Purqazi (SC)" -> "purqazi"; "Agra Cantt." -> "agracantt" */
export function normConst(s) {
  const k = (s || '')
    .toLowerCase()
    .replace(/^\d+[-\s]*/, '')
    .replace(/\s*\(sc\)|\s*\(st\)|\s*\(ex [^)]+\)/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '');
  return CONST_ALIASES[k] || k;
}

/**
 * Seat-key normaliser. Unlike normConst (which targets Latin GeoJSON and
 * MyNeta names and therefore drops everything outside [a-z0-9]), this keeps any
 * Unicode letter or digit, so Devanagari survives. That matters: Rajasthan
 * constituencies and UP's MLC names are written in Devanagari, and normConst
 * reduces every one of them to "", collapsing a whole state into one bucket.
 */
export function normKey(s) {
  return (s || '')
    .toLowerCase()
    .normalize('NFC')
    .replace(/\s*\((sc|st)\)/gi, '')
    .replace(/[^\p{L}\p{N}\p{M}]/gu, '');  // \p{M} keeps Devanagari matras
}

/** Numeric coercion that treats blanks and junk as 0. */
export function num(v) {
  const n = parseFloat(v);
  return Number.isNaN(n) ? 0 : n;
}

/** Numeric coercion that preserves "no data" as null. */
export function numOrNull(v) {
  if (v === null || v === undefined || String(v).trim() === '') return null;
  const n = parseFloat(v);
  return Number.isNaN(n) ? null : n;
}
