"""Scrape historical election winner affidavits (UP 2017, Rajasthan 2018, Lok Sabha 2019) from MyNeta.info
and Wikidata P8687 social follower counts for Neta_Social_Links.csv.
"""

import csv
import os
import sys
import time
import requests
from scrape_myneta import scrape_one

sys.stdout.reconfigure(encoding='utf-8', line_buffering=True)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, 'neta-tracker', 'public', 'data')

HIST_TARGETS = [
    ('UP_2017',        'https://myneta.info/UttarPradesh2017/index.php?action=show_winners&sort=default', os.path.join(DATA_DIR, 'MyNeta_UP_2017.csv')),
    ('Rajasthan_2018', 'https://myneta.info/Rajasthan2018/index.php?action=show_winners&sort=default',    os.path.join(DATA_DIR, 'MyNeta_Rajasthan_2018.csv')),
    ('LokSabha_2019',  'https://myneta.info/LokSabha2019/index.php?action=show_winners&sort=default',     os.path.join(DATA_DIR, 'MyNeta_LokSabha_2019.csv')),
]


def scrape_wikidata_followers():
    wiki_path = os.path.join(DATA_DIR, 'Wikipedia_Neta_Bios.csv')
    social_path = os.path.join(DATA_DIR, 'Neta_Social_Links.csv')
    with open(wiki_path, encoding='utf-8-sig') as f:
        wiki_rows = list(csv.DictReader(f))
    with open(social_path, encoding='utf-8-sig') as f:
        social_rows = list(csv.DictReader(f))

    s = requests.Session()
    s.headers.update({'User-Agent': 'NetaTrackerBot/1.0'})

    social_keys = {(r['scope'], r['constituency']) for r in social_rows}
    title_to_key = {w['wiki_title']: (w['scope'], w['constituency']) for w in wiki_rows if (w['scope'], w['constituency']) in social_keys}
    titles = list(title_to_key.keys())
    qid_to_keys = {}
    for i in range(0, len(titles), 50):
        for attempt in range(3):
            resp = s.get('https://en.wikipedia.org/w/api.php', params={
                'action': 'query', 'titles': '|'.join(titles[i:i + 50]),
                'prop': 'pageprops', 'ppprop': 'wikibase_item', 'format': 'json',
            }, timeout=20)
            if resp.status_code == 200 and resp.text.strip().startswith('{'):
                r = resp.json()
                for page in r.get('query', {}).get('pages', {}).values():
                    qid = page.get('pageprops', {}).get('wikibase_item')
                    key = title_to_key.get(page.get('title', ''))
                    if qid and key:
                        qid_to_keys.setdefault(qid, []).append(key)
                break
            time.sleep(2 * (attempt + 1))
        time.sleep(0.35)

    followers_map = {}  # (scope, constituency) -> {tw, fb, ig}
    qids = list(qid_to_keys.keys())
    for i in range(0, len(qids), 50):
        for attempt in range(3):
            resp = s.get('https://www.wikidata.org/w/api.php', params={
                'action': 'wbgetentities', 'ids': '|'.join(qids[i:i + 50]), 'props': 'claims', 'format': 'json',
            }, timeout=20)
            if resp.status_code == 200 and resp.text.strip().startswith('{'):
                wd = resp.json()
                for qid, ent in wd.get('entities', {}).items():
                    p8687 = ent.get('claims', {}).get('P8687', [])
                    if not p8687:
                        continue
                    counts = {'tw': 0, 'fb': 0, 'ig': 0}
                    for cl in p8687:
                        try:
                            amt = int(float(cl['mainsnak']['datavalue']['value']['amount']))
                        except Exception:
                            continue
                        quals = cl.get('qualifiers', {})
                        if 'P2002' in quals:
                            counts['tw'] = max(counts['tw'], amt)
                        elif 'P2013' in quals:
                            counts['fb'] = max(counts['fb'], amt)
                        elif 'P2003' in quals:
                            counts['ig'] = max(counts['ig'], amt)
                        elif not counts['tw']:
                            counts['tw'] = amt
                    for key in qid_to_keys.get(qid, []):
                        followers_map[key] = counts
                break
            time.sleep(2 * (attempt + 1))
        time.sleep(0.35)

    fields = ['scope', 'constituency', 'name', 'twitter', 'facebook', 'instagram', 'website', 'twitter_followers', 'facebook_followers', 'instagram_followers']
    enriched = 0
    for r in social_rows:
        c = followers_map.get((r['scope'], r['constituency']), {})
        r['twitter_followers'] = str(c.get('tw') or '') if r.get('twitter') and c.get('tw') else ''
        r['facebook_followers'] = str(c.get('fb') or '') if r.get('facebook') and c.get('fb') else ''
        r['instagram_followers'] = str(c.get('ig') or '') if r.get('instagram') and c.get('ig') else ''
        if r['twitter_followers'] or r['facebook_followers'] or r['instagram_followers']:
            enriched += 1

    with open(social_path, 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(social_rows)
    print(f'Enriched {enriched} social profiles with Wikidata follower counts -> {social_path}')


def main():
    for label, url, out_path in HIST_TARGETS:
        try:
            scrape_one(label, url, out_path)
        except Exception as e:
            print(f'[{label}] Error: {e}')
    scrape_wikidata_followers()


if __name__ == '__main__':
    main()
