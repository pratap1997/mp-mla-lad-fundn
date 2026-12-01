"""Scrape & merge official social media links (X/Twitter, Facebook, Instagram, Website)
from Sansad.in, Wikipedia external links, and Wikidata claims (P2002, P2013, P2003, P856).
"""

import csv
import os
import re
import sys
import time
import requests

sys.stdout.reconfigure(encoding='utf-8', line_buffering=True)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, 'neta-tracker', 'public', 'data')
OUT_CSV = os.path.join(DATA_DIR, 'Neta_Social_Links.csv')

SESSION = requests.Session()
SESSION.headers.update({
    'User-Agent': 'NetaTrackerBot/1.0 (https://github.com/pratap1997/mp-mla-lad-fundn; open civic data)'
})

BAD_VALS = {'', 'nil', 'na', 'n/a', '-', '--', 'none', 'no', 'null'}


def clean_social(val: str, kind: str) -> str:
    v = (val or '').strip().strip('/')
    if not v or v.lower() in BAD_VALS or ' ' in v and not v.startswith('http'):
        return ''
    if v.startswith('http://'):
        v = 'https://' + v[7:]
    if v.startswith('https://'):
        # Filter out generic share/home/search links
        if any(x in v.lower() for x in ('/share', '/sharer', '/intent/', '/search', '/hashtag')):
            return ''
        return v
    handle = v.lstrip('@').split('?')[0].strip('/')
    if not handle or handle.lower() in BAD_VALS:
        return ''
    if kind == 'twitter':
        return f'https://x.com/{handle}'
    if kind == 'facebook':
        return f'https://facebook.com/{handle}'
    if kind == 'instagram':
        return f'https://instagram.com/{handle}'
    return ''


def main():
    records = {}  # (scope, constituency) -> dict

    # 1. Seed from Sansad 18th LS MPs
    with open(os.path.join(DATA_DIR, 'Sansad_LokSabha_18_MPs.csv'), encoding='utf-8-sig') as f:
        for r in csv.DictReader(f):
            key = ('LS', r['constituency'])
            records[key] = {
                'scope': 'LS',
                'constituency': r['constituency'],
                'name': r['name'],
                'twitter': clean_social(r.get('twitter', ''), 'twitter'),
                'facebook': clean_social(r.get('facebook', ''), 'facebook'),
                'instagram': clean_social(r.get('instagram', ''), 'instagram'),
                'website': '',
            }

    # 2. Load Wikipedia bios (669 MPs & MLAs)
    wiki_rows = []
    with open(os.path.join(DATA_DIR, 'Wikipedia_Neta_Bios.csv'), encoding='utf-8-sig') as f:
        wiki_rows = list(csv.DictReader(f))

    title_to_key = {}
    for w in wiki_rows:
        key = (w['scope'], w['constituency'])
        title_to_key[w['wiki_title']] = key
        if key not in records:
            records[key] = {
                'scope': w['scope'],
                'constituency': w['constituency'],
                'name': w['name'],
                'twitter': '',
                'facebook': '',
                'instagram': '',
                'website': '',
            }

    titles = list(title_to_key.keys())
    qid_to_keys = {}

    print(f'Querying Wikipedia pageprops & extlinks for {len(titles)} politicians in batches of 50...')
    for i in range(0, len(titles), 50):
        batch = titles[i:i + 50]
        r = SESSION.get(
            'https://en.wikipedia.org/w/api.php',
            params={
                'action': 'query',
                'titles': '|'.join(batch),
                'prop': 'pageprops|extlinks',
                'ppprop': 'wikibase_item',
                'ellimit': 'max',
                'format': 'json',
            },
            timeout=20,
        ).json()
        for page in r.get('query', {}).get('pages', {}).values():
            t = page.get('title', '')
            key = title_to_key.get(t)
            if not key:
                continue
            qid = page.get('pageprops', {}).get('wikibase_item')
            if qid:
                qid_to_keys.setdefault(qid, []).append(key)
            rec = records[key]
            for el in page.get('extlinks', []):
                url = el.get('*', '')
                ul = url.lower()
                if not rec['twitter'] and ('twitter.com/' in ul or 'x.com/' in ul) and '/status/' not in ul:
                    rec['twitter'] = clean_social(url, 'twitter')
                elif not rec['facebook'] and 'facebook.com/' in ul and '/posts/' not in ul:
                    rec['facebook'] = clean_social(url, 'facebook')
                elif not rec['instagram'] and 'instagram.com/' in ul and '/p/' not in ul:
                    rec['instagram'] = clean_social(url, 'instagram')
        time.sleep(0.15)

    qids = list(qid_to_keys.keys())
    print(f'Querying Wikidata claims for {len(qids)} entities in batches of 50...')
    for i in range(0, len(qids), 50):
        batch = qids[i:i + 50]
        wd = SESSION.get(
            'https://www.wikidata.org/w/api.php',
            params={'action': 'wbgetentities', 'ids': '|'.join(batch), 'props': 'claims', 'format': 'json'},
            timeout=20,
        ).json()
        for qid, ent in wd.get('entities', {}).items():
            claims = ent.get('claims', {})
            tw = [x['mainsnak']['datavalue']['value'] for x in claims.get('P2002', []) if 'datavalue' in x.get('mainsnak', {})]
            fb = [x['mainsnak']['datavalue']['value'] for x in claims.get('P2013', []) if 'datavalue' in x.get('mainsnak', {})]
            ig = [x['mainsnak']['datavalue']['value'] for x in claims.get('P2003', []) if 'datavalue' in x.get('mainsnak', {})]
            wb = [x['mainsnak']['datavalue']['value'] for x in claims.get('P856', []) if 'datavalue' in x.get('mainsnak', {})]
            for key in qid_to_keys.get(qid, []):
                rec = records[key]
                if not rec['twitter'] and tw:
                    rec['twitter'] = clean_social(tw[0], 'twitter')
                if not rec['facebook'] and fb:
                    rec['facebook'] = clean_social(fb[0], 'facebook')
                if not rec['instagram'] and ig:
                    rec['instagram'] = clean_social(ig[0], 'instagram')
                if not rec['website'] and wb:
                    rec['website'] = wb[0]
        time.sleep(0.15)

    out_rows = [r for r in records.values() if r['twitter'] or r['facebook'] or r['instagram'] or r['website']]
    out_rows.sort(key=lambda r: (r['scope'], r['constituency']))
    fields = ['scope', 'constituency', 'name', 'twitter', 'facebook', 'instagram', 'website']
    with open(OUT_CSV, 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(out_rows)

    tw_c = sum(1 for r in out_rows if r['twitter'])
    fb_c = sum(1 for r in out_rows if r['facebook'])
    ig_c = sum(1 for r in out_rows if r['instagram'])
    print(f'Saved {len(out_rows)} profiles with social links -> {OUT_CSV}')
    print(f'  X/Twitter: {tw_c} | Facebook: {fb_c} | Instagram: {ig_c}')


if __name__ == '__main__':
    main()
