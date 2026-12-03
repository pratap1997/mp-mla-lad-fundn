"""
NeVA — member profiles and legislative activeness for any onboarded house
=========================================================================
The National e-Vidhan Application runs one codebase per house at
<subdomain>.neva.gov.in, so the scraper written for Uttar Pradesh
(scrape_neva_up.py) generalises once three UP-specific assumptions are
removed:

  * AssemblyID — UP indexes several assemblies and puts ?AssemblyID=18 on
    every link. Odisha has no such parameter. Here it is discovered from the
    member links and simply omitted when absent.
  * Language — each portal defaults to its own state language, so profile
    field labels differ (Hindi on UP, Odia on Odisha). The scraper asks for
    English via /Home/ChangeInEngCulture and, because that is not guaranteed
    to stick, matches labels against English *and* known Indic variants.
  * TLS — scrape_neva_up.py disables certificate verification globally.
    This one verifies by default; pass --insecure to opt out per run, and it
    will tell you which host needed it.

Usage:
  python scrape_neva.py                 list the known houses
  python scrape_neva.py ODI             scrape one house
  python scrape_neva.py ODI RAJ TN      scrape several
  python scrape_neva.py ALL             every live house (slow: hours)
  python scrape_neva.py ODI --questions also dump every individual question

Output per house:
  NeVA_States/<CODE>_NeVA_Members.csv      one row per member
  NeVA_States/<CODE>_NeVA_Questions.csv    with --questions only
"""

import argparse
import csv
import html as html_lib
import io
import json
import os
import re
import shutil
import ssl
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

sys.stdout.reconfigure(encoding='utf-8', line_buffering=True)

ROOT = os.path.dirname(os.path.abspath(__file__))
OUT_DIR = os.path.join(ROOT, 'NeVA_States')
COMBINED = os.path.join(ROOT, 'NeVA_AllStates_Members.csv')
PUBLIC_DATA = os.path.join(ROOT, 'neta-tracker', 'public', 'data')
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'

# Houses listed as "Digital House" (live) in the neva.gov.in directory.
# Councils are included separately where they exist.
HOUSES = [
    {'code': 'AS',  'state': 'Assam',             'sub': 'asla'},
    {'code': 'BR',  'state': 'Bihar',             'sub': 'bla'},
    {'code': 'DL',  'state': 'Delhi',             'sub': 'dla'},
    {'code': 'GJ',  'state': 'Gujarat',           'sub': 'gujarat'},
    {'code': 'HR',  'state': 'Haryana',           'sub': 'hrla'},
    {'code': 'HP',  'state': 'Himachal Pradesh',  'sub': 'hpvs'},
    {'code': 'MN',  'state': 'Manipur',           'sub': 'manipur'},
    {'code': 'ML',  'state': 'Meghalaya',         'sub': 'mgla'},
    {'code': 'MZ',  'state': 'Mizoram',           'sub': 'mizo'},
    {'code': 'NL',  'state': 'Nagaland',          'sub': 'nagaland'},
    {'code': 'ODI', 'state': 'Odisha',            'sub': 'odisha'},
    {'code': 'PY',  'state': 'Puducherry',        'sub': 'puddu'},
    {'code': 'PB',  'state': 'Punjab',            'sub': 'pvs'},
    {'code': 'RAJ', 'state': 'Rajasthan',         'sub': 'raj'},
    {'code': 'SK',  'state': 'Sikkim',            'sub': 'sikkim'},
    {'code': 'TN',  'state': 'Tamil Nadu',        'sub': 'tnla'},
    {'code': 'TR',  'state': 'Tripura',           'sub': 'tripura'},
    {'code': 'UP',  'state': 'Uttar Pradesh',     'sub': 'upvs'},
    {'code': 'UK',  'state': 'Uttarakhand',       'sub': 'utkh'},
]

# Profile labels vary by portal language. Each canonical field lists the
# label spellings seen so far; unmatched labels are kept verbatim in
# `extra_json` so a new language shows up in the data instead of vanishing.
LABELS = {
    'name':         ['name', 'नाम', 'ନାମ'],
    'father_name':  ["father's name", 'father name', 'पिता का नाम', 'ପିତାଙ୍କ ନାମ'],
    'dob':          ['date of birth', 'जन्म की तारीख', 'जन्म तिथि', 'ଜନ୍ମ ତାରିଖ'],
    'birthplace':   ['place of birth', 'जन्म स्थान', 'ଜନ୍ମ ସ୍ଥାନ'],
    'constituency': ['constituency', 'constituency name', 'निर्वाचन क्षेत्र का नाम',
                     'निर्वाचन क्षेत्र', 'ନିର୍ବାଚନ ମଣ୍ଡଳୀ'],
    'party':        ['party', 'party name', 'दल का नाम', 'ଦଳ'],
    'email':        ['email', 'e-mail', 'ईमेल', 'ଇମେଲ'],
    'phone':        ['mobile no', 'mobile number', 'mobile no.', 'मोबाइल नंबर', 'ମୋବାଇଲ'],
    'education':    ['educational qualification', 'highest qualification',
                     'उच्चतम योग्यता', 'शैक्षिक योग्यता', 'ଶିକ୍ଷାଗତ ଯୋଗ୍ୟତା'],
    'caste_category': ['caste category', 'category'],
    'interests':    ['hobbies', 'special interests', 'अभिरुचि', 'ଆଗ୍ରହ'],
    'profession':   ['profession', 'occupation', 'व्यवसाय'],
    'marital_status': ['marital status', 'वैवाहिक स्थिति'],
    'address':      ['local address', 'permanent address', 'पता'],
}


def label_key(text):
    """Normalise a profile label for lookup.

    Portals use typographic apostrophes — "Father’s Name", not
    "Father's Name" — so a straight-quote table silently misses the field and
    it ends up in extra_json instead.
    """
    return (text.lower()
                .replace('’', "'").replace('‘', "'")
                .replace(' ', ' ')
                .rstrip(':').strip())


LABEL_LOOKUP = {label_key(variant): field
                for field, variants in LABELS.items() for variant in variants}

MEMBER_FIELDS = [
    'house_code', 'state', 'member_id', 'assembly_id', 'name', 'name_alt',
    'constituency', 'party', 'photo_url', 'neva_url', 'father_name', 'dob',
    'birthplace', 'email', 'phone', 'caste_category', 'education',
    'profession', 'marital_status', 'address', 'interests',
    'q_total', 'q_starred', 'q_unstarred',
    'q_short', 'notices', 'committees', 'q_by_year_json', 'extra_json',
]
# What the tracker actually reads. The repo keeps every column; the copy the
# browser downloads on every page load does not need the ones nothing renders
# — extra_json alone is 36% of the file.
WEB_FIELDS = [
    'state', 'member_id', 'name', 'name_alt', 'constituency', 'party',
    'photo_url', 'neva_url', 'father_name', 'dob', 'birthplace', 'email',
    'phone', 'caste_category', 'education', 'interests', 'q_total',
    'q_starred', 'q_unstarred', 'q_short', 'notices', 'committees',
    'q_by_year_json',
]

QUESTION_FIELDS = [
    'house_code', 'state', 'member_id', 'name', 'constituency',
    'q_id', 'q_no', 'q_type', 'date', 'year', 'minister', 'subject',
]


class Session:
    """One cookie-bearing opener per thread, pointed at a single house."""

    def __init__(self, base, insecure=False):
        self.base = base
        self.insecure = insecure
        self.local = threading.local()
        self.tls_fallback = False

    def _context(self):
        if not self.insecure:
            return ssl.create_default_context()
        ctx = ssl.create_default_context()
        ctx.check_hostname = False
        ctx.verify_mode = ssl.CERT_NONE
        return ctx

    def opener(self):
        if not hasattr(self.local, 'opener'):
            import http.cookiejar
            cj = http.cookiejar.CookieJar()
            op = urllib.request.build_opener(
                urllib.request.HTTPCookieProcessor(cj),
                urllib.request.HTTPSHandler(context=self._context()),
            )
            try:
                op.open(urllib.request.Request(self.base + '/', headers={'User-Agent': UA}), timeout=30).read()
                # Ask for English; harmless if the house ignores it.
                op.open(urllib.request.Request(
                    f'{self.base}/Home/ChangeInEngCulture?langCulCode=hi-IN',
                    headers={'User-Agent': UA, 'Referer': self.base + '/'}), timeout=30).read()
            except Exception:
                pass
            self.local.opener = op
        return self.local.opener

    def get(self, path, xhr=True, retries=3):
        url = path if path.startswith('http') else self.base + path
        headers = {'User-Agent': UA, 'Referer': self.base + '/'}
        if xhr:
            headers['X-Requested-With'] = 'XMLHttpRequest'
        for attempt in range(retries):
            try:
                req = urllib.request.Request(url, headers=headers)
                with self.opener().open(req, timeout=45) as r:
                    return r.read().decode('utf-8', 'replace')
            except ssl.SSLCertVerificationError:
                self.tls_fallback = True
                return ''
            except Exception:
                if attempt == retries - 1:
                    return ''
                time.sleep(1.5 * (attempt + 1))
        return ''


def clean(s):
    if not s:
        return ''
    s = html_lib.unescape(s)
    s = re.sub(r'<[^>]+>', ' ', s)
    return re.sub(r'\s+', ' ', s).strip()


def discover_members(sess):
    """Member ids from the contact directory, with AssemblyID if the house uses one."""
    html = ''
    for path in ('/ContactDirectory/MenuContactDirec',
                 '/ContactDirectory',
                 '/ContactDirectory/FetchMembersList?MLT=0&MSLT=0'):
        html = sess.get(path, xhr=path.endswith('FetchMembersList'))
        if '/Member/Details/' in html:
            break
    if '/Member/Details/' not in html:
        return [], None

    found, order = {}, []
    for mid, aid in re.findall(r'/Member/Details/(\d+)(?:\?AssemblyID=(\d+))?', html):
        if mid not in found:
            found[mid] = aid or ''
            order.append(mid)

    # The dominant assembly id, when the house uses one at all.
    ids = [a for a in found.values() if a]
    assembly_id = max(set(ids), key=ids.count) if ids else None

    members = []
    for mid in order:
        members.append({'member_id': mid, 'assembly_id': found[mid] or assembly_id or ''})

    # Card markup carries the photo and names; match them back by member id.
    for card in re.split(r'<div class="col-md-6 mb-4 col-item search-item">', html)[1:]:
        m_id = re.search(r'/Member/Details/(\d+)', card)
        if not m_id:
            continue
        mid = m_id.group(1)
        img = re.search(r'<img[^>]+src="([^"]+)"[^>]*alt="([^"]*)"', card)
        h3 = re.search(r'<h3>(.*?)</h3>', card, re.S)
        h6 = re.search(r'<h6>(.*?)</h6>', card, re.S)
        for m in members:
            if m['member_id'] == mid:
                m['photo_url'] = img.group(1) if img else ''
                m['name'] = clean(img.group(2)) if img else ''
                m['name_alt'] = clean(h3.group(1)) if h3 else ''
                m['party'] = clean(h6.group(1)) if h6 else ''
                break
    return members, assembly_id


def with_assembly(path, assembly_id):
    return f'{path}&AssemblyID={assembly_id}' if assembly_id else path


def parse_profile(sess, member_id, assembly_id):
    raw = sess.get(with_assembly(f'/Member/Member_ProfileDetail?MemberId={member_id}', assembly_id))
    fields, extra = {}, {}
    pairs = re.findall(r'<div class="info-label">(.*?)</div>\s*<div class="info-desc">(.*?)</div>', raw, re.S)
    if not pairs:
        pairs = re.findall(r'<th[^>]*>(.*?)</th>\s*<td[^>]*>(.*?)</td>', raw, re.S)
    for k, v in pairs:
        key = clean(k).rstrip(':').strip()
        val = clean(v)
        if not key or not val:
            continue
        canonical = LABEL_LOOKUP.get(label_key(key))
        if canonical:
            fields.setdefault(canonical, val)
        else:
            extra[key] = val
    return fields, extra


def normalize_q_type(raw_t):
    t = raw_t.lower()
    if 'अतारांकित' in raw_t or 'unstarred' in t:
        return 'Unstarred'
    if 'तारांकित' in raw_t or 'starred' in t:
        return 'Starred'
    if 'अल्प' in raw_t or 'short' in t:
        return 'Short Notice'
    return raw_t or 'Other'


def extract_year(date_str):
    m = re.search(r'(\d{2,4})\s*$', (date_str or '').strip())
    if not m:
        return ''
    y = m.group(1)
    return ('20' + y) if len(y) == 2 else y


def parse_questions(sess, member_id, assembly_id):
    raw = sess.get(with_assembly(f'/Member/Member_Question?MemberId={member_id}', assembly_id))
    tbody = re.search(r'<tbody>(.*?)</tbody>', raw, re.S)
    if not tbody:
        return []
    out = []
    for tr in re.findall(r'<tr>(.*?)</tr>', tbody.group(1), re.S):
        tds = re.findall(r'<td[^>]*>(.*?)</td>', tr, re.S)
        if len(tds) < 6:
            continue
        q_id = re.search(r'QuestionDetails\((\d+)\)', tds[1])
        date = clean(tds[3])
        out.append({
            'q_id': q_id.group(1) if q_id else '',
            'q_no': clean(tds[1]),
            'q_type': normalize_q_type(clean(tds[2])),
            'date': date,
            'year': extract_year(date),
            'minister': clean(tds[4]),
            'subject': clean(tds[5]),
        })
    return out


def count_rows(sess, endpoint, member_id, assembly_id):
    raw = sess.get(with_assembly(f'/Member/{endpoint}?MemberId={member_id}', assembly_id))
    tbody = re.search(r'<tbody>(.*?)</tbody>', raw, re.S)
    return len(re.findall(r'<tr>', tbody.group(1))) if tbody else 0


def scrape_member(sess, house, m, want_questions):
    mid, aid = m['member_id'], m.get('assembly_id') or None
    fields, extra = parse_profile(sess, mid, aid)
    questions = parse_questions(sess, mid, aid)
    by_year = {}
    for q in questions:
        key = q['year'] or 'Unknown'
        by_year[key] = by_year.get(key, 0) + 1

    row = {
        'house_code': house['code'],
        'state': house['state'],
        'member_id': mid,
        'assembly_id': aid or '',
        'name': fields.get('name') or m.get('name', ''),
        'name_alt': m.get('name_alt', ''),
        'constituency': fields.get('constituency', ''),
        'party': fields.get('party') or m.get('party', ''),
        'photo_url': m.get('photo_url', ''),
        'neva_url': f"{sess.base}/Member/Details/{mid}" + (f'?AssemblyID={aid}' if aid else ''),
        'father_name': fields.get('father_name', ''),
        'dob': fields.get('dob', ''),
        'birthplace': fields.get('birthplace', ''),
        'email': fields.get('email', ''),
        'phone': fields.get('phone', ''),
        'caste_category': fields.get('caste_category', ''),
        'education': fields.get('education', ''),
        'profession': fields.get('profession', ''),
        'marital_status': fields.get('marital_status', ''),
        'address': fields.get('address', ''),
        'interests': fields.get('interests', ''),
        'q_total': len(questions),
        'q_starred': sum(1 for q in questions if q['q_type'] == 'Starred'),
        'q_unstarred': sum(1 for q in questions if q['q_type'] == 'Unstarred'),
        'q_short': sum(1 for q in questions if q['q_type'] == 'Short Notice'),
        'notices': count_rows(sess, 'Member_Notice', mid, aid),
        'committees': count_rows(sess, 'Member_Committee', mid, aid),
        'q_by_year_json': json.dumps(by_year, ensure_ascii=False),
        'extra_json': json.dumps(extra, ensure_ascii=False) if extra else '',
    }

    q_rows = []
    if want_questions:
        for q in questions:
            q_rows.append({
                'house_code': house['code'], 'state': house['state'],
                'member_id': mid, 'name': row['name'],
                'constituency': row['constituency'], **q,
            })
    return row, q_rows


def write_csv(path, rows, fields):
    if not rows:
        return
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with io.open(path, 'w', encoding='utf-8-sig', newline='') as fh:
        w = csv.DictWriter(fh, fieldnames=fields, extrasaction='ignore')
        w.writeheader()
        w.writerows(rows)
    print(f'    wrote {len(rows):,} rows -> {os.path.relpath(path, ROOT)}')


def scrape_house(house, want_questions, insecure, workers):
    base = f"https://{house['sub']}.neva.gov.in"
    sess = Session(base, insecure=insecure)
    print(f"\n{house['code']:<4} {house['state']:<18} {base}")

    members, assembly_id = discover_members(sess)
    if not members:
        note = ' (certificate verification failed — retry with --insecure)' if sess.tls_fallback else ''
        print(f'    no members found{note}')
        return [], []
    print(f"    {len(members)} members"
          + (f', assembly {assembly_id}' if assembly_id else ', no AssemblyID'))

    rows, q_rows = [], []
    with ThreadPoolExecutor(max_workers=workers) as ex:
        futures = {ex.submit(scrape_member, sess, house, m, want_questions): m for m in members}
        done = 0
        for fut in as_completed(futures):
            try:
                row, qs = fut.result()
            except Exception as exc:
                print(f'    member failed: {exc}')
                continue
            rows.append(row)
            q_rows.extend(qs)
            done += 1
            if done % 25 == 0 or done == len(members):
                print(f'    {done}/{len(members)}')

    rows.sort(key=lambda r: int(r['member_id']))
    write_csv(os.path.join(OUT_DIR, f"{house['code']}_NeVA_Members.csv"), rows, MEMBER_FIELDS)
    if want_questions:
        write_csv(os.path.join(OUT_DIR, f"{house['code']}_NeVA_Questions.csv"), q_rows, QUESTION_FIELDS)

    with_q = sum(1 for r in rows if r['q_total'])
    print(f"    {with_q}/{len(rows)} members with questions · "
          f"{sum(r['q_total'] for r in rows):,} questions total")
    return rows, q_rows


def combine_houses():
    """Merge every per-house members file into one export for the tracker.

    Rebuilt on every run from whatever is on disk, so adding a house to the
    tracker needs no code change — just a scrape.
    """
    if not os.path.isdir(OUT_DIR):
        return 0
    rows = []
    for name in sorted(os.listdir(OUT_DIR)):
        if not name.endswith('_NeVA_Members.csv'):
            continue
        with io.open(os.path.join(OUT_DIR, name), encoding='utf-8-sig', newline='') as fh:
            rows.extend(csv.DictReader(fh))
    if not rows:
        return 0
    rows.sort(key=lambda r: (r.get('state', ''), r.get('constituency', '')))
    write_csv(COMBINED, rows, MEMBER_FIELDS)
    if os.path.isdir(PUBLIC_DATA):
        # Slim copy for the browser: same rows, only the columns the page uses.
        write_csv(os.path.join(PUBLIC_DATA, os.path.basename(COMBINED)), rows, WEB_FIELDS)
    houses = {r.get('house_code') for r in rows}
    print(f'    {len(rows):,} members across {len(houses)} houses')
    return len(rows)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('houses', nargs='*', help='house codes, or ALL')
    ap.add_argument('--questions', action='store_true', help='also dump every individual question')
    ap.add_argument('--insecure', action='store_true', help='skip TLS verification (say why in the commit)')
    ap.add_argument('--workers', type=int, default=6)
    args = ap.parse_args()

    if not args.houses:
        print('Known live NeVA houses:\n')
        for h in HOUSES:
            print(f"  {h['code']:<5} {h['state']:<18} {h['sub']}.neva.gov.in")
        print('\nPass one or more codes, or ALL.')
        return 0

    wanted = HOUSES if args.houses == ['ALL'] else [h for h in HOUSES if h['code'] in args.houses]
    unknown = set(args.houses) - {h['code'] for h in HOUSES} - {'ALL'}
    if unknown:
        print(f'unknown house code(s): {", ".join(sorted(unknown))}')

    totals = []
    for house in wanted:
        rows, _ = scrape_house(house, args.questions, args.insecure, args.workers)
        totals.append((house['code'], len(rows), sum(r['q_total'] for r in rows)))

    print('\nSummary')
    for code, n, q in totals:
        print(f'  {code:<5} {n:>4} members · {q:>6} questions')

    print('\nCombined export')
    combine_houses()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
