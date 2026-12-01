"""Normalize and live-verify all social media & website URLs in Neta_Social_Links.csv.
Removes broken, malformed, login-redirect, or unreachable links.
"""

import csv
import os
import re
import sys
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed
import requests

sys.stdout.reconfigure(encoding='utf-8', line_buffering=True)

CSV_PATH = os.path.join(
    os.path.dirname(os.path.abspath(__file__)),
    'neta-tracker', 'public', 'data', 'Neta_Social_Links.csv'
)

HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
}


def normalize_url(raw: str, kind: str) -> str:
    v = (raw or '').strip()
    if not v or ' ' in v:
        return ''
    # Fix nested http(s):// or www. inside path
    m_nested = re.search(r'(https?://[^\s]+)$', v[8:], re.I)
    if m_nested:
        v = m_nested.group(1)
    m_www = re.search(r'((?:www\.)?(?:twitter\.com|x\.com|facebook\.com|instagram\.com)/[^\s]+)$', v, re.I)
    if m_www:
        v = 'https://' + m_www.group(1)

    if v.startswith('http://'):
        v = 'https://' + v[7:]
    if not v.startswith('https://'):
        return ''

    parsed = urllib.parse.urlparse(v)
    host = parsed.netloc.lower()
    path = parsed.path

    # Extract x.com/i/flow/login?redirect_after_login=%2Fhandle
    if 'x.com' in host or 'twitter.com' in host:
        qs = urllib.parse.parse_qs(parsed.query)
        if 'redirect_after_login' in qs:
            redir = urllib.parse.unquote(qs['redirect_after_login'][0]).strip('/')
            if redir and ' ' not in redir:
                return f'https://x.com/{redir.lstrip("@")}'
        if not (host.endswith('x.com') or host.endswith('twitter.com')):
            return ''
        seg = path.strip('/').split('/')[0].lstrip('@')
        if not seg or seg.lower() in ('i', 'home', 'explore', 'search', 'login', 'share', 'intent'):
            return ''
        if not re.match(r'^[A-Za-z0-9_]{1,30}$', seg):
            return ''
        return f'https://x.com/{seg}'

    if 'facebook.com' in host or 'fb.com' in host:
        if not (host.endswith('facebook.com') or host.endswith('fb.com')):
            return ''
        clean_path = path.strip('/')
        if not clean_path or clean_path.lower().startswith(('login', 'share', 'sharer', 'watch', 'help', 'policies')):
            return ''
        # Keep profile.php?id=... if present
        if clean_path == 'profile.php' and parsed.query:
            return f'https://www.facebook.com/profile.php?{parsed.query}'
        seg = clean_path.lstrip('@')
        return f'https://www.facebook.com/{seg}'

    if 'instagram.com' in host:
        if not host.endswith('instagram.com'):
            return ''
        seg = path.strip('/').split('/')[0].lstrip('@')
        if not seg or seg.lower() in ('explore', 'accounts', 'p', 'reel', 'reels', 'stories'):
            return ''
        if not re.match(r'^[A-Za-z0-9._]{1,40}$', seg):
            return ''
        return f'https://www.instagram.com/{seg}'

    if kind == 'website':
        if '.' not in host or 'googlepages.com' in host:
            return ''
        return v

    return ''


def check_live(url: str, kind: str) -> bool:
    if not url:
        return False
    try:
        r = requests.get(url, headers=HEADERS, timeout=10, allow_redirects=True)
        final_u = (r.url or '').lower()
        if r.status_code >= 400 and not (kind in ('facebook', 'instagram', 'twitter') and r.status_code in (400, 403, 429)):
            return False
        if any(bad in final_u for bad in ('accounts.google.com', 'suspended', 'page-not-found')):
            return False
        # For x.com / twitter, 404 means user doesn't exist
        if r.status_code == 404:
            return False
        return True
    except Exception:
        return False


def main():
    with open(CSV_PATH, encoding='utf-8-sig') as f:
        rows = list(csv.DictReader(f))

    # First normalize all URLs
    tasks = {}  # (idx, col) -> normalized_url
    for idx, r in enumerate(rows):
        for col in ('twitter', 'facebook', 'instagram', 'website'):
            norm = normalize_url(r.get(col, ''), col)
            r[col] = norm
            if norm:
                tasks[(idx, col)] = norm

    print(f'Normalized {len(tasks)} candidate URLs across {len(rows)} profiles. Verifying live...')
    kept = 0
    dropped = 0
    with ThreadPoolExecutor(max_workers=14) as ex:
        fut_map = {ex.submit(check_live, url, col): (idx, col, url) for (idx, col), url in tasks.items()}
        for i, fut in enumerate(as_completed(fut_map), 1):
            idx, col, url = fut_map[fut]
            ok = fut.result()
            if ok:
                kept += 1
            else:
                rows[idx][col] = ''
                dropped += 1
            if i % 150 == 0 or i == len(fut_map):
                print(f'  [{i}/{len(fut_map)}] verified (kept={kept}, removed={dropped})')

    out = [r for r in rows if r['twitter'] or r['facebook'] or r['instagram'] or r['website']]
    fields = ['scope', 'constituency', 'name', 'twitter', 'facebook', 'instagram', 'website']
    with open(CSV_PATH, 'w', newline='', encoding='utf-8-sig') as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        w.writerows(out)

    print(f'Saved {len(out)} verified profiles -> {CSV_PATH}')
    print(f'  X/Twitter: {sum(1 for r in out if r["twitter"])} | Facebook: {sum(1 for r in out if r["facebook"])} | Instagram: {sum(1 for r in out if r["instagram"])} | Website: {sum(1 for r in out if r["website"])}')


if __name__ == '__main__':
    main()
