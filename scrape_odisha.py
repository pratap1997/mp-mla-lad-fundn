"""
Odisha MLALADS Scraper — mlalads.odisha.gov.in
==============================================
Per-work MLA-LAD records from Odisha's Planning & Convergence Department
portal, which exposes a DataTables server-side endpoint:

  GET /MIS/MISReport/GetMLAWiseRecommendedWorkDetailsReport

Two things about this endpoint, both found by watching the portal's own
network traffic rather than guessing:

  1. DistrictId=0 returns the whole state in one paged sweep (18,962 works
     for 2025-26), so there is no need to walk the 30 districts.
  2. The response uses the LEGACY DataTables envelope: rows arrive in
     `aaData` and the count in `iTotalDisplayRecords`. The modern `data` and
     `recordsFiltered` keys are present but always empty/zero, so reading
     them yields a silent, totally empty scrape.
  3. recommendationAmount is an amount RECOMMENDED by the MLA, not money
     spent. Odisha does not publish expenditure per work, so the tracker
     registers this state with spend: false.

The per-work feed only covers 2025-26 onward; the portal launched in August
2025. Earlier years exist solely as a state-level annual summary at
/IPMS/LegacyReport (1997-98 to 2024-25), which this script also captures.

Output:
  Odisha_MLALAD/MLA_LAD_Odisha_Works.csv    one row per recommended work (~5 MB)
  Odisha_MLALAD/MLA_LAD_Odisha_Summary.csv  one row per constituency per year
  Odisha_MLALAD/MLA_LAD_Odisha_Legacy.csv   state-level totals, 1997-98 on

Only the summary is copied into neta-tracker/public/data/: the tracker's fund
table is per member per year, and making every visitor download 5 MB of
individual works to render it would be wasteful. The works file stays in the
repo for analysis and download.
"""

import csv
import io
import json
import os
import re
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

sys.stdout.reconfigure(encoding='utf-8', line_buffering=True)

BASE = 'https://mlalads.odisha.gov.in'
REPORT_URL = f'{BASE}/MIS/MISReport/GetMLAWiseRecommendedWorkDetailsReport'
LEGACY_URL = f'{BASE}/IPMS/LegacyReport'

OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'Odisha_MLALAD')
PUBLIC_DATA = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                           'neta-tracker', 'public', 'data')
WORKS_CSV = os.path.join(OUT_DIR, 'MLA_LAD_Odisha_Works.csv')
SUMMARY_CSV = os.path.join(OUT_DIR, 'MLA_LAD_Odisha_Summary.csv')
LEGACY_CSV = os.path.join(OUT_DIR, 'MLA_LAD_Odisha_Legacy.csv')

HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
    'Accept': 'application/json, text/javascript, */*; q=0.01',
    'X-Requested-With': 'XMLHttpRequest',
    'Referer': f'{BASE}/IPMS/Report',
}

# District codes as the portal's own dropdown lists them.
DISTRICTS = {
    '344': 'Anugola', '345': 'Balangir', '346': 'Baleshwar', '347': 'Baragada',
    '348': 'Bhadrak', '349': 'Boudh', '350': 'Kataka', '351': 'Debagada',
    '352': 'Dhenkanal', '353': 'Gajapati', '354': 'Ganjam',
    '355': 'Jagatsinghpur', '356': 'Jajpur', '357': 'Jharsuguda',
    '358': 'Kalahandi', '359': 'Kandhamala', '360': 'Kendrapada',
    '361': 'Kendujhar', '362': 'Khordha', '363': 'Koraput',
    '364': 'Malkangiri', '365': 'Mayurbhanj', '366': 'Nabarangpur',
    '367': 'Nayagada', '368': 'Nuapada', '369': 'Puri', '370': 'Rayagada',
    '371': 'Sambalpur', '372': 'Subarnapur', '373': 'Sundaragada',
}

# FinancialYear takes the opening year: 2025 -> 2025-26.
YEARS = ['2025', '2026']

# Column order the endpoint expects; `data` names double as the JSON row keys.
# These must match the portal's own request exactly. The project column is
# `workDescription`, NOT `projectName` as the visible table header suggests;
# sending the wrong name makes the endpoint return zero rows without erroring.
COLUMNS = [
    'rowNumber', 'financialYear', 'districtName', 'constituencyName',
    'fullName', 'letterNo', 'strRecommendationDate', 'recommendationAmount',
    'projectId', 'workDescription', 'workStatus',
]
# Columns the portal marks non-orderable (first and last).
NOT_ORDERABLE = {0, 10}

PAGE_SIZE = 500
RETRIES = 3
PAUSE = 0.4          # courtesy delay between requests


def build_query(district_id, year, start, length):
    """DataTables query string plus this report's own filters."""
    params = [
        ('draw', '1'),
        ('start', str(start)),
        ('length', str(length)),
    ]
    for i, name in enumerate(COLUMNS):
        params += [
            (f'columns[{i}][data]', name),
            (f'columns[{i}][name]', ''),
            (f'columns[{i}][searchable]', 'true'),
            (f'columns[{i}][orderable]', 'false' if i in NOT_ORDERABLE else 'true'),
            (f'columns[{i}][search][value]', ''),
            (f'columns[{i}][search][regex]', 'false'),
        ]
    params += [
        ('order[0][column]', '0'),
        ('order[0][dir]', 'asc'),
        ('order[0][name]', ''),
        ('search[value]', ''),
        ('search[regex]', 'false'),
        ('DistrictId', district_id),      # required — see module docstring
        ('FinancialYear', year),
        ('ConstituencyId', '0'),
        ('MlaId', '0'),
        ('ExtSearch', ''),
        ('_', str(int(time.time() * 1000))),
    ]
    return urllib.parse.urlencode(params)


def fetch_page(district_id, year, start, length=PAGE_SIZE):
    url = f'{REPORT_URL}?{build_query(district_id, year, start, length)}'
    for attempt in range(1, RETRIES + 1):
        try:
            req = urllib.request.Request(url, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.loads(resp.read().decode('utf-8'))
        except Exception as exc:
            if attempt == RETRIES:
                print(f'    give up after {RETRIES} tries: {exc}')
                return None
            time.sleep(2 * attempt)
    return None


def clean(value):
    """Collapse whitespace; the portal pads several fields with newlines."""
    return re.sub(r'\s+', ' ', str(value if value is not None else '')).strip()


def scrape_works():
    """All works for every year, state-wide (DistrictId=0), paged."""
    rows = []
    for year in YEARS:
        label = f'{year}-{str(int(year) + 1)[-2:]}'
        start, expected = 0, None
        print()
        print(f'Financial year {label}')
        while True:
            payload = fetch_page('0', year, start)
            if payload is None:
                break
            if expected is None:
                # Legacy DataTables envelope: the count is iTotalDisplayRecords.
                expected = payload.get('iTotalDisplayRecords') or 0
                print(f'  {expected:,} works to fetch')
            batch = payload.get('aaData') or []
            for r in batch:
                rows.append({
                    'financial_year': clean(r.get('financialYear')) or label,
                    'district': clean(r.get('districtName')),
                    'constituency': clean(r.get('constituencyName')),
                    'mla_name': clean(r.get('fullName')),
                    'letter_no': clean(r.get('letterNo')),
                    'recommended_date': clean(r.get('strRecommendationDate')),
                    'recommended_amount_lakh': clean(r.get('recommendationAmount')),
                    'project_code': clean(r.get('projectId')),
                    'project_name': clean(r.get('workDescription')),
                    'work_category': clean(r.get('workCategory')),
                    'work_status': clean(r.get('workStatus')),
                })
            start += len(batch)
            print(f'    {start:,} / {expected:,}')
            if not batch or start >= expected:
                break
            time.sleep(PAUSE)
    return rows


def scrape_legacy():
    """State-level annual totals, 1997-98 to 2024-25, from the legacy page."""
    try:
        req = urllib.request.Request(LEGACY_URL, headers={'User-Agent': HEADERS['User-Agent']})
        with urllib.request.urlopen(req, timeout=60) as resp:
            html = resp.read().decode('utf-8', 'ignore')
    except Exception as exc:
        print(f'legacy report unavailable: {exc}')
        return []

    rows = []
    for tr in re.findall(r'<tr[^>]*>(.*?)</tr>', html, re.S | re.I):
        cells = [clean(re.sub(r'<[^>]+>', ' ', td))
                 for td in re.findall(r'<t[dh][^>]*>(.*?)</t[dh]>', tr, re.S | re.I)]
        if len(cells) < 8 or not re.match(r'^\d{4}-\d{2}$', cells[1]):
            continue
        rows.append({
            'financial_year': cells[1],
            'recommended_amount_lakh': cells[2],
            'sanctioned_amount_lakh': cells[3],
            'expenditure_lakh': cells[4],
            'projects_sanctioned': cells[5],
            'projects_completed': cells[6],
            'projects_ongoing': cells[7],
        })
    return rows


def summarise(works):
    """Collapse works into one row per constituency per financial year."""
    buckets = {}
    for w in works:
        key = (w['financial_year'], w['district'], w['constituency'])
        b = buckets.setdefault(key, {
            'financial_year': w['financial_year'],
            'district': w['district'],
            'constituency': w['constituency'],
            'mla_name': w['mla_name'],
            'works_recommended': 0,
            'works_completed': 0,
            'works_in_progress': 0,
            'works_rejected': 0,
            'recommended_amount_lakh': 0.0,
        })
        b['works_recommended'] += 1
        status = w['work_status'].lower()
        if 'complet' in status:
            b['works_completed'] += 1
        elif 'progress' in status:
            b['works_in_progress'] += 1
        elif 'reject' in status:
            b['works_rejected'] += 1
        try:
            b['recommended_amount_lakh'] += float(w['recommended_amount_lakh'] or 0)
        except ValueError:
            pass
        if not b['mla_name']:
            b['mla_name'] = w['mla_name']

    rows = sorted(buckets.values(),
                  key=lambda r: (r['financial_year'], r['district'], r['constituency']))
    for r in rows:
        r['recommended_amount_lakh'] = round(r['recommended_amount_lakh'], 5)
    return rows


def write_csv(path, rows, fields):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with io.open(path, 'w', encoding='utf-8-sig', newline='') as fh:
        writer = csv.DictWriter(fh, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)
    print(f'wrote {len(rows):,} rows -> {os.path.relpath(path)}')


def main():
    works = scrape_works()
    if works:
        write_csv(WORKS_CSV, works, list(works[0].keys()))
        summary = summarise(works)
        write_csv(SUMMARY_CSV, summary, list(summary[0].keys()))
        if os.path.isdir(PUBLIC_DATA):
            shutil.copyfile(SUMMARY_CSV, os.path.join(PUBLIC_DATA, os.path.basename(SUMMARY_CSV)))
            print(f'copied summary into {os.path.relpath(PUBLIC_DATA)}')
    else:
        print('no works scraped — are rows still in aaData?')

    legacy = scrape_legacy()
    if legacy:
        write_csv(LEGACY_CSV, legacy, list(legacy[0].keys()))

    if works:
        total = sum(float(r['recommended_amount_lakh'] or 0) for r in works)
        seats = {(r['district'], r['constituency']) for r in works}
        print(f'\n{len(works):,} works · {len(seats)} constituencies · '
              f'recommended Rs {total/100:,.0f} Cr')


if __name__ == '__main__':
    main()
