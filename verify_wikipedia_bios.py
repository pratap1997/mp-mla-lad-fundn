"""
Drop Wikipedia biographies that cannot be confirmed to be about the right person.

scrape_wikipedia.py picks the first search hit whose title contains every part
of the legislator's name and whose snippet looks political. That is not enough:
"Anil Kumar" (MLA, 13-Purqazi, UP) matched "A. P. Anil Kumar", a Congress
minister from Kerala, and "Manohar Lal" (227-Mehroni, UP) matched Manohar Lal
Khattar. On a transparency portal, attaching the wrong person's biography to a
named legislator is worse than showing no biography at all.

A row is dropped only when the article positively CONTRADICTS the seat: it
names some other Indian state while never naming the legislator's own state or
constituency. That keeps correct-but-terse biographies (Sarbananda Sonowal for
Dibrugarh, Shivraj Singh Chouhan for Vidisha) while removing the genuine
cross-state mismatches. A legislator's state comes from the roster: Uttar
Pradesh for UP rows, and the Sansad/PRS state column for Lok Sabha rows.

Note: wiki_summary holds only the article's lead paragraphs, so this is a
conservative filter over existing data, not a substitute for re-scraping with
verification (scrape_wikipedia.py now applies the same check at fetch time).

Usage:  python verify_wikipedia_bios.py [--apply]
Without --apply it only reports what would be dropped.
"""
import csv
import io
import os
import shutil
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
TARGETS = [
    os.path.join(ROOT, 'neta-tracker', 'public', 'data', 'Wikipedia_Neta_Bios.csv'),
    os.path.join(ROOT, 'Wikipedia_Neta_Bios.csv'),
]
FIELDS = ['scope', 'constituency', 'name', 'wiki_title', 'wiki_url',
          'wiki_summary', 'wiki_key_years', 'wiki_keywords']


def constituency_label(constituency: str) -> str:
    """'13-Purqazi' -> 'purqazi'; plain names pass through."""
    return constituency.lower().split('-', 1)[-1].strip()


STATES = [
    'uttar pradesh', 'andhra pradesh', 'arunachal pradesh', 'himachal pradesh',
    'madhya pradesh', 'tamil nadu', 'west bengal', 'jammu and kashmir',
    'maharashtra', 'karnataka', 'rajasthan', 'gujarat', 'telangana', 'kerala',
    'odisha', 'jharkhand', 'chhattisgarh', 'uttarakhand', 'haryana', 'punjab',
    'bihar', 'assam', 'goa', 'manipur', 'meghalaya', 'mizoram', 'nagaland',
    'tripura', 'sikkim', 'delhi', 'puducherry', 'ladakh',
]


def expected_state(row: dict, ls_states: dict) -> str:
    if row.get('scope') == 'UP':
        return 'uttar pradesh'
    return (ls_states.get(row.get('constituency', '').strip().lower()) or '').lower()


def corroborates(row: dict, ls_states: dict | None = None) -> bool:
    """False only when the article contradicts the seat (see module docstring)."""
    text = f"{row.get('wiki_summary', '')} {row.get('wiki_keywords', '')} {row.get('wiki_title', '')}".lower()
    const = constituency_label(row.get('constituency', ''))
    if len(const) > 3 and const in text:
        return True
    own = expected_state(row, ls_states or {})
    if own and own in text:
        return True
    others = [s for s in STATES if s in text and (not own or s != own)]
    # "madhya pradesh" contains "pradesh" but not another state's full name, so
    # a substring hit here really is a different state being named.
    return not others


def load_ls_states() -> dict:
    """constituency (lowercased) -> state, from the Sansad and PRS exports."""
    out = {}
    for name, const_col, state_col in (
        ('Sansad_LokSabha_18_MPs.csv', 'constituency', 'state'),
        ('PRS_LokSabha_18_Activeness.csv', 'Constituency', 'State'),
    ):
        path = os.path.join(ROOT, 'neta-tracker', 'public', 'data', name)
        if not os.path.exists(path):
            continue
        with io.open(path, encoding='utf-8-sig', newline='') as fh:
            for r in csv.DictReader(fh):
                key = (r.get(const_col) or '').strip().lower()
                val = (r.get(state_col) or '').strip()
                if key and val:
                    out.setdefault(key, val)
    return out


def main() -> int:
    apply_changes = '--apply' in sys.argv
    ls_states = load_ls_states()
    print(f'Lok Sabha constituency->state entries: {len(ls_states)}')
    for path in TARGETS:
        if not os.path.exists(path):
            print(f'skip (missing): {path}')
            continue
        with io.open(path, encoding='utf-8-sig', newline='') as fh:
            rows = list(csv.DictReader(fh))
        keep = [r for r in rows if corroborates(r, ls_states)]
        drop = [r for r in rows if not corroborates(r, ls_states)]
        print(f'\n{os.path.relpath(path, ROOT)}: {len(rows)} rows -> keep {len(keep)}, drop {len(drop)}')
        for r in drop[:40]:
            print(f"  DROP {r['scope']:3} {r['constituency']:<28} {r['name']:<24} -> {r['wiki_title']}")
        if len(drop) > 40:
            print(f'  ... and {len(drop) - 40} more')
        if apply_changes and drop:
            shutil.copyfile(path, path + '.bak')
            with io.open(path, 'w', encoding='utf-8-sig', newline='') as fh:
                writer = csv.DictWriter(fh, fieldnames=FIELDS)
                writer.writeheader()
                for r in keep:
                    writer.writerow({k: r.get(k, '') for k in FIELDS})
            print(f'  written (backup at {os.path.basename(path)}.bak)')
    if not apply_changes:
        print('\nDry run. Re-run with --apply to rewrite the CSVs.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
