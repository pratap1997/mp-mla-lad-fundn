import React, { Suspense, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';

const GraphicWalker = React.lazy(() =>
  import('@kanaries/graphic-walker').then(mod => ({ default: mod.GraphicWalker }))
);

const FUND_FIELDS = [
  { fid: 'state', name: 'State', semanticType: 'nominal', analyticType: 'dimension' },
  { fid: 'year', name: 'Financial Year', semanticType: 'ordinal', analyticType: 'dimension' },
  { fid: 'house', name: 'House / Scheme', semanticType: 'nominal', analyticType: 'dimension' },
  { fid: 'district', name: 'District', semanticType: 'nominal', analyticType: 'dimension' },
  { fid: 'allocated', name: 'Allocated (Lakhs)', semanticType: 'quantitative', analyticType: 'measure' },
  { fid: 'sanctioned', name: 'Sanctioned (Lakhs)', semanticType: 'quantitative', analyticType: 'measure' },
  { fid: 'spent', name: 'Expenditure (Lakhs)', semanticType: 'quantitative', analyticType: 'measure' },
  { fid: 'remaining', name: 'Remaining (Lakhs)', semanticType: 'quantitative', analyticType: 'measure' },
];

const NEVA_FIELDS = [
  { fid: 'name_en', name: 'MLA Name', semanticType: 'nominal', analyticType: 'dimension' },
  { fid: 'constituency_hi', name: 'Constituency', semanticType: 'nominal', analyticType: 'dimension' },
  { fid: 'party_hi', name: 'Party', semanticType: 'nominal', analyticType: 'dimension' },
  { fid: 'education', name: 'Education', semanticType: 'nominal', analyticType: 'dimension' },
  { fid: 'caste_category', name: 'Category', semanticType: 'nominal', analyticType: 'dimension' },
  { fid: 'q_total_18', name: 'Total Questions', semanticType: 'quantitative', analyticType: 'measure' },
  { fid: 'q_starred_18', name: 'Starred Questions', semanticType: 'quantitative', analyticType: 'measure' },
  { fid: 'q_unstarred_18', name: 'Unstarred Questions', semanticType: 'quantitative', analyticType: 'measure' },
  { fid: 'q_short_18', name: 'Short Notice', semanticType: 'quantitative', analyticType: 'measure' },
  { fid: 'notices_18', name: 'Notices Raised', semanticType: 'quantitative', analyticType: 'measure' },
  { fid: 'committees_18', name: 'Committees', semanticType: 'quantitative', analyticType: 'measure' },
];

function BIExplorer({ records, nevaRecords }) {
  const [dataset, setDataset] = useState('funds');

  const activeData = useMemo(() => {
    if (dataset === 'neva' && nevaRecords?.length) {
      return nevaRecords.map(n => ({
        name_en: n.name_en || '',
        constituency_hi: n.constituency_hi || '',
        party_hi: n.party_hi || '',
        education: n.education || 'Unspecified',
        caste_category: n.caste_category || 'Unspecified',
        q_total_18: Number(n.q_total_18 || 0),
        q_starred_18: Number(n.q_starred_18 || 0),
        q_unstarred_18: Number(n.q_unstarred_18 || 0),
        q_short_18: Number(n.q_short_18 || 0),
        notices_18: Number(n.notices_18 || 0),
        committees_18: Number(n.committees_18 || 0),
      }));
    }
    return records;
  }, [dataset, records, nevaRecords]);

  const activeFields = dataset === 'neva' && nevaRecords?.length ? NEVA_FIELDS : FUND_FIELDS;

  return (
    <div className="bi-studio">
      <div className="bi-toolbar" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="map-controls" role="group" aria-label="Select Graphic Walker dataset">
          <button
            type="button"
            className={`map-btn${dataset === 'funds' ? ' is-active' : ''}`}
            onClick={() => setDataset('funds')}
          >
            LAD Funds: UP + Rajasthan ({records.length.toLocaleString('en-IN')})
          </button>
          {nevaRecords?.length ? (
            <button
              type="button"
              className={`map-btn${dataset === 'neva' ? ' is-active' : ''}`}
              onClick={() => setDataset('neva')}
            >
              UP NeVA Activeness ({nevaRecords.length} MLAs)
            </button>
          ) : null}
        </div>
        <span style={{ fontSize: '.78rem', color: 'var(--color-text-muted)' }}>
          Powered by Kanaries Graphic Walker: drag fields to X / Y / Color
        </span>
      </div>

      <div className="gw-host">
        <Suspense fallback={<div className="loading-row"><span className="spinner" /> Loading Graphic Walker BI Studio…</div>}>
          <GraphicWalker
            key={dataset}
            data={activeData}
            fields={activeFields}
            appearance="light"
            hideDataSourceConfig
          />
        </Suspense>
      </div>
    </div>
  );
}

let explorerRoot = null;
export function mountExplorer(container, records, nevaRecords = []) {
  if (!container) return;
  if (!explorerRoot) explorerRoot = createRoot(container);
  explorerRoot.render(<BIExplorer records={records} nevaRecords={nevaRecords} />);
}
