"""
MyNeta — sitting MLA affidavits for every state assembly
========================================================
Most states publish no MLA-LAD works data at all (see STATE_PORTAL_SURVEY.md),
but MyNeta/ADR carries Election Commission affidavit data for every state
assembly election. That gives party, declared assets, liabilities, criminal
cases and education for the winners of each state's most recent election —
i.e. the sitting MLAs — which is enough to put every state in the tracker
even where no fund data exists.

How it works:

  1. /state_assembly.php?state=<State> lists that state's elections, each
     linking to <Slug>/index.php?action=show_winners.
  2. The newest slug by year is the current assembly.
  3. Winners are parsed with the same table layout scrape_myneta.py uses.

Output:
  MyNeta_States/MyNeta_<Slug>.csv          one file per state
  MyNeta_AllStates_MLAs.csv                every state combined, with State
                                           and Election Year columns
  Copies the combined file into neta-tracker/public/data/

Re-running is cheap and idempotent. Pass state names to limit the run:
  python scrape_myneta_all_states.py Odisha Karnataka
"""

import csv
import io
import os
import re
import shutil
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

sys.stdout.reconfigure(encoding='utf-8', line_buffering=True)

BASE = 'https://myneta.info'
ROOT = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(ROOT, 'MyNeta_States')
COMBINED = os.path.join(ROOT, 'MyNeta_AllStates_MLAs.csv')
PUBLIC_DATA = os.path.join(ROOT, 'neta-tracker', 'public', 'data')

HDRS = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'}
PAUSE = 1.0          # be polite to a volunteer-run site
RETRIES = 3

# As listed under "State Assemblies" on myneta.info.
STATES = [
    'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chattisgarh',
    'Delhi', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh',
    'Jammu And Kashmir', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh',
    'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha',
    'Puducherry', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana',
    'Tripura', 'Uttarakhand', 'Uttar Pradesh', 'West Bengal',
]

FIELDS = [
    'State', 'Election', 'Election Year', 'SNo', 'Candidate', 'Constituency',
    'Party', 'Criminal Cases', 'Education', 'Assets (INR)', 'Liabilities (INR)',
    'Assets Display', 'Liabilities Display', 'MyNeta URL',
]


def fetch(url):
    for attempt in range(1, RETRIES + 1):
        try:
            req = urllib.request.Request(url, headers=HDRS)
            with urllib.request.urlopen(req, timeout=45) as resp:
                return resp.read().decode('utf-8', 'ignore')
        except Exception as exc:
            if attempt == RETRIES:
                print(f'    fetch failed: {url} ({exc})')
                return None
            time.sleep(2 * attempt)
    return None


def clean_text(raw):
    txt = re.sub(r'<[^>]+>', ' ', raw)
    txt = (txt.replace('&nbsp;', ' ').replace('&amp;', '&')
              .replace('&#039;', "'").replace('&quot;', '"').replace('\xa0', ' '))
    return re.sub(r'\s+', ' ', txt).strip()


def parse_rupees(raw):
    m = re.search(r'Rs\s*([\d,]+)', raw)
    if not m:
        return 0
    try:
        return int(m.group(1).replace(',', ''))
    except ValueError:
        return 0


def latest_election(state):
    """Newest <slug, year> for a state, from its state_assembly page."""
    html = fetch(f'{BASE}/state_assembly.php?state={urllib.parse.quote(state)}')
    if not html:
        return None, None

    best = (None, -1)
    # MyNeta writes these hrefs UNQUOTED — href=/Odisha2024/index.php?action=…
    # so the quotes must be optional or the pattern matches nothing at all.
    pattern = r'href=["\']?(/?[^"\'\s>]*index\.php\?action=show_winners[^"\'\s>]*)'
    for href in re.findall(pattern, html, re.I):
        slug = href.strip('/').split('/')[0]
        if not slug or 'index.php' in slug:
            continue
        year_m = re.search(r'(\d{4})', slug)
        if not year_m:
            continue
        year = int(year_m.group(1))
        if year > best[1]:
            best = (slug, year)
    return best if best[0] else (None, None)


def scrape_winners(state, slug, year):
    url = f'{BASE}/{slug}/index.php?action=show_winners&sort=default'
    html = fetch(url)
    if not html:
        return []
    base_dir = url.rsplit('/', 1)[0] + '/'

    records = []
    for tr in re.findall(r'<tr[^>]*>(.*?)</tr>', html, re.S):
        tds = re.findall(r'<td[^>]*>(.*?)</td>', tr, re.S)
        if len(tds) < 8:
            continue
        sno = clean_text(tds[0])
        if not sno.isdigit():
            continue

        link_m = re.search(r'href=["\']?([^"\'\s>]*candidate\.php[^"\'\s>]*)', tds[1], re.I)
        if link_m:
            href = link_m.group(1)
            profile = (BASE + href) if href.startswith('/') else (base_dir + href)
        else:
            profile = ''

        cases = clean_text(tds[4])
        assets_raw = clean_text(tds[6])
        liab_raw = clean_text(tds[7])
        records.append({
            'State': state,
            'Election': slug,
            'Election Year': year,
            'SNo': sno,
            'Candidate': clean_text(tds[1]),
            'Constituency': clean_text(tds[2]),
            'Party': clean_text(tds[3]),
            'Criminal Cases': int(cases) if cases.isdigit() else 0,
            'Education': clean_text(tds[5]),
            'Assets (INR)': parse_rupees(assets_raw),
            'Liabilities (INR)': parse_rupees(liab_raw),
            'Assets Display': assets_raw.split('~')[0].strip(),
            'Liabilities Display': liab_raw.split('~')[0].strip(),
            'MyNeta URL': profile,
        })
    return records


def write_csv(path, rows):
    os.makedirs(os.path.dirname(path) or '.', exist_ok=True)
    with io.open(path, 'w', encoding='utf-8-sig', newline='') as fh:
        w = csv.DictWriter(fh, fieldnames=FIELDS)
        w.writeheader()
        w.writerows(rows)


def main():
    wanted = sys.argv[1:] or STATES
    os.makedirs(OUT_DIR, exist_ok=True)

    combined, summary = [], []
    for state in wanted:
        slug, year = latest_election(state)
        if not slug:
            print(f'{state:<20} no election page found')
            summary.append((state, '-', 0))
            time.sleep(PAUSE)
            continue

        rows = scrape_winners(state, slug, year)
        if rows:
            write_csv(os.path.join(OUT_DIR, f'MyNeta_{slug}.csv'), rows)
            combined.extend(rows)
        print(f'{state:<20} {slug:<22} {len(rows):>4} winners')
        summary.append((state, slug, len(rows)))
        time.sleep(PAUSE)

    if combined:
        write_csv(COMBINED, combined)
        print(f'\nwrote {len(combined):,} MLAs across '
              f'{len({r["State"] for r in combined})} states -> '
              f'{os.path.relpath(COMBINED, ROOT)}')
        if os.path.isdir(PUBLIC_DATA):
            shutil.copyfile(COMBINED, os.path.join(PUBLIC_DATA, os.path.basename(COMBINED)))
            print(f'copied into {os.path.relpath(PUBLIC_DATA, ROOT)}')

    missing = [s for s, slug, n in summary if not n]
    if missing:
        print(f'\nno data for: {", ".join(missing)}')


if __name__ == '__main__':
    main()
