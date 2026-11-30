"""Scrape 18th Lok Sabha sitting MP profiles (bio, contact, social links, photo) from sansad.in API."""

import csv
import html
import json
import os
import re
import socket
import ssl
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

socket.setdefaulttimeout(12)
sys.stdout.reconfigure(encoding='utf-8', line_buffering=True)

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
OUT_CSV = os.path.join(BASE_DIR, 'neta-tracker', 'public', 'data', 'Sansad_LokSabha_18_MPs.csv')
CTX = ssl._create_unverified_context()
HDRS = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'}


def get_json(url: str) -> dict:
    req = urllib.request.Request(url, headers=HDRS)
    raw = urllib.request.urlopen(req, timeout=25, context=CTX).read().decode('utf-8', 'ignore')
    return json.loads(raw)


def strip_html(val) -> str:
    if not val:
        return ''
    if isinstance(val, list):
        val = ', '.join(str(x) for x in val if x)
    text = re.sub(r'<br\s*/?>', ', ', str(val), flags=re.I)
    text = re.sub(r'<[^>]+>', ' ', text)
    return re.sub(r'\s+', ' ', html.unescape(text)).strip(' ,')


def fetch_detail(mpsno: int, summary: dict) -> dict | None:
    try:
        d = get_json(f'https://sansad.in/api_ls/member/{mpsno}')
    except Exception:
        d = summary
    return {
        'mpsno': mpsno,
        'name': strip_html(d.get('fullName') or summary.get('mpFirstLastName') or ''),
        'first_last_name': strip_html(d.get('firstLastName') or summary.get('mpFirstLastName') or ''),
        'constituency': strip_html(d.get('constituency') or summary.get('constName') or ''),
        'state': strip_html(d.get('stateName') or summary.get('stateName') or ''),
        'party_short': strip_html(d.get('partySname') or summary.get('partySname') or ''),
        'party_full': strip_html(d.get('partyFname') or summary.get('partyFname') or ''),
        'photo_url': d.get('photoUrl') or summary.get('imageUrl') or '',
        'dob': strip_html(d.get('dateOfBirth') or summary.get('dob') or ''),
        'birthplace': strip_html(d.get('birthPlace') or ''),
        'father_name': strip_html(d.get('fatherName') or ''),
        'spouse_name': strip_html(d.get('spouseName') or ''),
        'education': strip_html(d.get('education') or d.get('qualificationName') or summary.get('qualification') or ''),
        'profession': strip_html(d.get('mainProfessionName') or summary.get('profession') or ''),
        'category': strip_html(d.get('categoryCode') or summary.get('categoryCode') or ''),
        'email': strip_html(d.get('email') or summary.get('email') or ''),
        'phone': strip_html(d.get('personalPhone') or d.get('delhiPhone') or summary.get('personalPhone') or ''),
        'address': strip_html(d.get('permanentFaddr') or d.get('presentFaddr') or ''),
        'terms': strip_html(d.get('loksabhaExpr') or summary.get('lsExpr') or ''),
        'twitter': strip_html(d.get('twitter') or ''),
        'facebook': strip_html(d.get('facebook') or ''),
        'instagram': strip_html(d.get('instagram') or ''),
        'linkedin': strip_html(d.get('linkedIn') or ''),
        'interests': strip_html(d.get('interest') or d.get('social') or ''),
    }


def main():
    print('Fetching 18th Lok Sabha sitting MP list from sansad.in...')
    data = get_json('https://sansad.in/api_ls/member')
    members = data.get('membersDtoList', [])
    sitting = [m for m in members if m.get('status') == 'Sitting' or m.get('lastLoksabha') == 18]
    print(f'Found {len(sitting)} sitting/18th LS MPs. Fetching detailed profiles...')

    rows = []
    with ThreadPoolExecutor(max_workers=8) as ex:
        futs = [ex.submit(fetch_detail, m['mpsno'], m) for m in sitting if m.get('mpsno')]
        for i, fut in enumerate(as_completed(futs), 1):
            res = fut.result()
            if res:
                rows.append(res)
            if i % 100 == 0 or i == len(futs):
                print(f'  [{i}/{len(futs)}] fetched')

    rows.sort(key=lambda r: (r['state'], r['constituency']))
    os.makedirs(os.path.dirname(OUT_CSV), exist_ok=True)
    fields = list(rows[0].keys()) if rows else []
    with open(OUT_CSV, 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(rows)

    print(f'Saved {len(rows)} MP profiles -> {OUT_CSV}')


if __name__ == '__main__':
    main()
