"""Scrape Wikipedia summaries, key years, and career keywords for 18th Lok Sabha MPs and UP MLAs.
Uses kohjiaxuan/Wikipedia-Article-Scraper (wikiscrape.py) patterns + MediaWiki search disambiguation.
"""

import csv
import io
import os
import re
import sys
import time
import contextlib
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
import requests
from bs4 import BeautifulSoup
import wikiscrape

sys.stdout.reconfigure(encoding='utf-8', line_buffering=True)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, 'neta-tracker', 'public', 'data')
OUT_CSV = os.path.join(DATA_DIR, 'Wikipedia_Neta_Bios.csv')

SESSION = requests.Session()
SESSION.headers.update({
    'User-Agent': 'NetaTrackerBot/1.0 (https://github.com/pratap1997/mp-mla-lad-fundn; open civic data)'
})

POL_HINTS = (
    'politician', 'member of parliament', 'lok sabha', 'vidhan sabha',
    'legislative assembly', 'constituency', 'minister', 'chief minister',
    'bharatiya janata party', 'indian national congress', 'samajwadi party',
    'uttar pradesh', 'india', 'mla', 'mp',
)


def norm_name(s: str) -> str:
    s = re.sub(r'^(Shri|Smt\.?|Dr\.?|Km\.?|Km|Er\.?|Prof\.?|Adv\.?|श्री|श्रीमती|डॉ\.)\s+', '', (s or '').strip(), flags=re.I)
    return re.sub(r'\s+', ' ', s).strip()


def get_with_retry(url: str, params=None) -> requests.Response | None:
    for attempt in range(3):
        try:
            time.sleep(0.12)
            r = SESSION.get(url, params=params, timeout=12)
            if r.status_code in (429, 503):
                time.sleep(2 * (attempt + 1))
                continue
            return r
        except Exception:
            time.sleep(1)
    return None


def find_wiki_title(name: str, constituency: str, scope: str) -> str | None:
    clean = norm_name(name)
    if not clean:
        return None
    house_hint = 'Lok Sabha' if scope == 'LS' else 'Uttar Pradesh MLA'
    queries = [
        f'"{clean}" Indian politician',
        f'"{clean}" "{constituency}"',
    ]
    bad_prefixes = ('electoral history', 'list of', 'cabinet', 'ministry', '2024 ', '2022 ', '2019 ')
    name_parts = [p.lower() for p in clean.split() if len(p) >= 3]
    if not name_parts:
        return None

    for q in queries:
        r = get_with_retry(
            'https://en.wikipedia.org/w/api.php',
            params={'action': 'query', 'list': 'search', 'srsearch': q, 'srlimit': 4, 'format': 'json'},
        )
        if not r or r.status_code != 200:
            continue
        hits = r.json().get('query', {}).get('search', [])
        for h in hits:
            title = h.get('title', '')
            tl = title.lower()
            if tl.startswith(bad_prefixes) or 'constituency' in tl or '(disambiguation)' in tl:
                continue
            snippet = re.sub(r'<[^>]+>', ' ', h.get('snippet', '')).lower()
            if sum(1 for p in name_parts if p in tl) < len(name_parts):
                continue
            if any(k in snippet for k in POL_HINTS) or constituency.lower() in snippet:
                return title
    return None


def scrape_article(title: str) -> tuple[str, str, str, str] | None:
    """Use wikiscrape.py cleaning + summary/years/keywords extraction."""
    url = 'https://en.wikipedia.org/wiki/' + title.replace(' ', '_')
    try:
        resp = get_with_retry(url)
        if not resp or resp.status_code != 200:
            return None
        soup = BeautifulSoup(resp.text, 'html.parser')
        paras = []
        all_p = soup.select('div.mw-parser-output p')
        for p in all_p:
            if p.find_parent('table') or p.find_parent('div', class_='hatnote'):
                continue
            txt = re.sub(r'\[\d+\]|\[[a-z]\]', '', p.get_text(' ', strip=True))
            txt = re.sub(r'\s+', ' ', txt).strip()
            if len(txt) > 45 and 'may refer to:' not in txt.lower():
                paras.append(txt)
            if len(paras) >= 2 and sum(len(x) for x in paras) >= 350:
                break
        if not paras:
            return None
        summary = ' '.join(paras)
        if not any(k in summary.lower() for k in POL_HINTS):
            return None
        if len(summary) > 650:
            summary = summary[:647].rsplit(' ', 1)[0] + '…'

        full_text = ' '.join(
            re.sub(r'\[\d+\]', '', p.get_text(' ', strip=True))
            for p in all_p if not p.find_parent('table')
        )
        years = [y for y in re.findall(r'\b(19[5-9]\d|20[0-2]\d)\b', full_text)]
        top_years = ', '.join(y for y, _ in Counter(years).most_common(5))

        words = re.findall(r'\b[a-z]{4,}\b', full_text.lower())
        stop = {'that', 'with', 'from', 'this', 'were', 'been', 'have', 'which', 'their', 'also', 'after', 'into', 'under', 'over', 'between', 'during', 'where', 'when', 'they', 'them', 'than', 'more', 'other', 'such', 'first', 'indian', 'india'}
        top_words = ', '.join(w for w, _ in Counter(w for w in words if w not in stop).most_common(6))
        return url, summary, top_years, top_words
    except Exception:
        return None


INDIAN_STATES = [
    'uttar pradesh', 'andhra pradesh', 'arunachal pradesh', 'himachal pradesh',
    'madhya pradesh', 'tamil nadu', 'west bengal', 'jammu and kashmir',
    'maharashtra', 'karnataka', 'rajasthan', 'gujarat', 'telangana', 'kerala',
    'odisha', 'jharkhand', 'chhattisgarh', 'uttarakhand', 'haryana', 'punjab',
    'bihar', 'assam', 'goa', 'manipur', 'meghalaya', 'mizoram', 'nagaland',
    'tripura', 'sikkim', 'delhi', 'puducherry', 'ladakh',
]

# constituency (lowercased) -> state, filled by main() for Lok Sabha seats.
LS_STATES: dict[str, str] = {}


def article_fits_seat(scope: str, constituency: str, title: str,
                      summary: str, keywords: str) -> bool:
    """False when the article contradicts the seat it was fetched for."""
    text = f'{summary} {keywords} {title}'.lower()
    const = constituency.lower().split('-', 1)[-1].strip()
    if len(const) > 3 and const in text:
        return True
    own = 'uttar pradesh' if scope == 'UP' else LS_STATES.get(constituency.strip().lower(), '').lower()
    if own and own in text:
        return True
    return not [st for st in INDIAN_STATES if st in text and st != own]


def process_one(item: tuple[str, str, str]) -> dict | None:
    scope, constituency, name = item
    title = find_wiki_title(name, constituency, scope)
    if not title:
        return None
    res = scrape_article(title)
    if not res:
        return None
    url, summary, top_years, top_words = res
    # Title + "is an Indian politician" is not proof of identity: "Anil Kumar"
    # matched a Kerala minister and "Manohar Lal" matched Haryana's CM. Reject a
    # candidate article that names another Indian state and never names this
    # legislator's own state or constituency. See verify_wikipedia_bios.py,
    # which applies the same rule to an already-scraped CSV.
    if not article_fits_seat(scope, constituency, title, summary, top_words):
        return None
    return {
        'scope': scope,
        'constituency': constituency,
        'name': norm_name(name),
        'wiki_title': title,
        'wiki_url': url,
        'wiki_summary': summary,
        'wiki_key_years': top_years,
        'wiki_keywords': top_words,
    }


def main():
    targets = []
    seen = set()

    ls_path = os.path.join(DATA_DIR, 'Sansad_LokSabha_18_MPs.csv')
    with open(ls_path, encoding='utf-8-sig') as f:
        for r in csv.DictReader(f):
            key = ('LS', r['constituency'])
            if r.get('state'):
                LS_STATES[r['constituency'].strip().lower()] = r['state'].strip()
            if key not in seen and r.get('name'):
                seen.add(key)
                targets.append(('LS', r['constituency'], r['name']))

    up_path = os.path.join(DATA_DIR, 'UP_VidhanSabha_18_MLAs.csv')
    with open(up_path, encoding='utf-8-sig') as f:
        for r in csv.DictReader(f):
            key = ('UP', r['ac_name_en'])
            if key not in seen and r.get('mla_name_en'):
                seen.add(key)
                targets.append(('UP', r['ac_name_en'], r['mla_name_en']))

    limit = int(sys.argv[1]) if len(sys.argv) > 1 else len(targets)
    targets = targets[:limit]
    existing = {}
    if os.path.exists(OUT_CSV):
        with open(OUT_CSV, encoding='utf-8-sig') as f:
            for r in csv.DictReader(f):
                existing[(r['scope'], r['constituency'])] = r

    todo = [t for t in targets if (t[0], t[1]) not in existing]
    print(f'Scraping Wikipedia articles for {len(todo)} remaining MPs & MLAs ({len(existing)} cached)...')

    rows = list(existing.values())
    with ThreadPoolExecutor(max_workers=3) as ex:
        futs = [ex.submit(process_one, t) for t in todo]
        for i, fut in enumerate(as_completed(futs), 1):
            res = fut.result()
            if res:
                rows.append(res)
            if i % 100 == 0 or i == len(todo):
                print(f'  [{i}/{len(todo)}] checked ({len(rows)} total Wikipedia bios)')

    rows.sort(key=lambda r: (r['scope'], r['constituency']))
    fields = ['scope', 'constituency', 'name', 'wiki_title', 'wiki_url', 'wiki_summary', 'wiki_key_years', 'wiki_keywords']
    with open(OUT_CSV, 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)
    print(f'Saved {len(rows)} Wikipedia bios -> {OUT_CSV}')


if __name__ == '__main__':
    main()
