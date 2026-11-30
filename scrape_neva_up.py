"""
Scrape Uttar Pradesh Vidhan Sabha NeVA Portal (https://upvs.neva.gov.in/)
Collects:
  1. 18th Assembly Member Profiles (bio, education, father's name, DOB, contact, photo, interests)
  2. 18th Assembly Questions per MLA (Starred, Unstarred, Short Notice, Date, Minister, Subject)
  3. 18th Assembly Notices & Committees count per MLA
  4. 17th Assembly Questions summary per MLA (for multi-assembly comparison)
Outputs:
  - UP_NeVA_Member_Activeness.csv (1 row per MLA)
  - UP_NeVA_Questions_18.csv (all individual questions in 18th Assembly)
  Copies both to neta-tracker/public/data/
"""
import csv
import html as html_lib
import http.cookiejar
import json
import os
import re
import shutil
import ssl
import threading
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

BASE = "https://upvs.neva.gov.in"
OUT_DIR = os.path.dirname(os.path.abspath(__file__))
PUBLIC_DATA = os.path.join(OUT_DIR, "neta-tracker", "public", "data")

_thread_local = threading.local()
_ctx = ssl._create_unverified_context()


def get_opener():
    if not hasattr(_thread_local, "opener"):
        cj = http.cookiejar.CookieJar()
        opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(cj),
            urllib.request.HTTPSHandler(context=_ctx),
        )
        # Warm session cookie + Hindi culture
        req = urllib.request.Request(
            BASE + "/",
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"},
        )
        with opener.open(req, timeout=25) as r:
            r.read()
        _thread_local.opener = opener
    return _thread_local.opener


def fetch(url, xhr=True, retries=3):
    for attempt in range(retries):
        try:
            opener = get_opener()
            h = {
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
                "Referer": BASE + "/",
            }
            if xhr:
                h["X-Requested-With"] = "XMLHttpRequest"
            req = urllib.request.Request(url, headers=h)
            with opener.open(req, timeout=30) as r:
                return r.read().decode("utf-8", errors="replace")
        except Exception:
            if attempt == retries - 1:
                return ""
    return ""


def clean_text(s):
    if not s:
        return ""
    s = html_lib.unescape(s)
    s = re.sub(r"<[^>]+>", " ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def parse_member_cards(assembly_id):
    raw = fetch(f"{BASE}/ContactDirectory/FetchMembersList?MLT=0&MSLT=0&Assemblyid={assembly_id}", xhr=True)
    cards = re.split(r'<div class="col-md-6 mb-4 col-item search-item">', raw)[1:]
    members = []
    seen = set()
    for c in cards:
        m_id = re.search(rf'/Member/Details/(\d+)\?AssemblyID={assembly_id}', c)
        if not m_id:
            continue
        mid = m_id.group(1)
        if mid in seen:
            continue
        seen.add(mid)
        m_img = re.search(r'<img[^>]+src="([^"]+)"[^>]*alt="([^"]*)"', c)
        photo = m_img.group(1) if m_img else ""
        name_en = clean_text(m_img.group(2)) if m_img else ""
        m_h3 = re.search(r'<h3>(.*?)</h3>', c, re.DOTALL)
        name_hi = clean_text(m_h3.group(1)) if m_h3 else ""
        m_h6 = re.search(r'<h6>(.*?)</h6>', c, re.DOTALL)
        party_hi = clean_text(m_h6.group(1)) if m_h6 else ""
        # Constituency from card body table if present
        m_const = re.search(r'(?:निर्वाचन क्षेत्र|Constituency)[^<]*</th>\s*<td[^>]*>(.*?)</td>', c, re.DOTALL)
        const_hi = clean_text(m_const.group(1)) if m_const else ""
        members.append({
            "member_id": mid,
            "name_en": name_en,
            "name_hi": name_hi,
            "party_hi": party_hi,
            "constituency_hi": const_hi,
            "photo_url": photo,
            "neva_url": f"{BASE}/Member/Details/{mid}?AssemblyID={assembly_id}",
        })
    return members


def normalize_q_type(raw_t):
    t = raw_t.lower()
    if "अतारांकित" in raw_t or "unstarred" in t:
        return "Unstarred"
    if "तारांकित" in raw_t or "starred" in t:
        return "Starred"
    if "अल्प" in raw_t or "short" in t:
        return "Short Notice"
    return raw_t or "Other"


def extract_year(date_str):
    m = re.search(r'(\d{2,4})$', date_str.strip())
    if not m:
        return ""
    y = m.group(1)
    if len(y) == 2:
        return "20" + y
    return y


def parse_questions(member_id, assembly_id):
    raw = fetch(f"{BASE}/Member/Member_Question?MemberId={member_id}&AssemblyID={assembly_id}", xhr=True)
    if not raw or "tblDataList1" not in raw:
        return []
    tbody = re.search(r'<tbody>(.*?)</tbody>', raw, re.DOTALL)
    if not tbody:
        return []
    rows = re.findall(r'<tr>(.*?)</tr>', tbody.group(1), re.DOTALL)
    questions = []
    for r in rows:
        tds = re.findall(r'<td[^>]*>(.*?)</td>', r, re.DOTALL)
        if len(tds) < 6:
            continue
        q_id_m = re.search(r'QuestionDetails\((\d+)\)', tds[1])
        q_id = q_id_m.group(1) if q_id_m else ""
        q_no = clean_text(tds[1])
        q_type = normalize_q_type(clean_text(tds[2]))
        q_date = clean_text(tds[3])
        minister = clean_text(tds[4])
        subject = clean_text(tds[5])
        questions.append({
            "q_id": q_id,
            "q_no": q_no,
            "q_type": q_type,
            "date": q_date,
            "year": extract_year(q_date),
            "minister": minister,
            "subject": subject,
        })
    return questions


def parse_profile_detail(member_id, assembly_id):
    raw = fetch(f"{BASE}/Member/Member_ProfileDetail?MemberId={member_id}&AssemblyID={assembly_id}", xhr=True)
    info = {}
    pairs = re.findall(r'<div class="info-label">(.*?)</div>\s*<div class="info-desc">(.*?)</div>', raw, re.DOTALL)
    for k, v in pairs:
        kk = clean_text(k).rstrip(":").strip()
        vv = clean_text(v)
        if kk and vv:
            info[kk] = vv
    return info


def count_table_rows(endpoint, member_id, assembly_id):
    raw = fetch(f"{BASE}/Member/{endpoint}?MemberId={member_id}&AssemblyID={assembly_id}", xhr=True)
    tbody = re.search(r'<tbody>(.*?)</tbody>', raw, re.DOTALL)
    if not tbody:
        return 0
    return len(re.findall(r'<tr>', tbody.group(1)))


def scrape_member_18(m):
    mid = m["member_id"]
    prof = parse_profile_detail(mid, 18)
    qs = parse_questions(mid, 18)
    notices = count_table_rows("Member_Notice", mid, 18)
    committees = count_table_rows("Member_Committee", mid, 18)

    starred = sum(1 for q in qs if q["q_type"] == "Starred")
    unstarred = sum(1 for q in qs if q["q_type"] == "Unstarred")
    short_n = sum(1 for q in qs if q["q_type"] == "Short Notice")
    by_year = {}
    for q in qs:
        y = q["year"] or "Unknown"
        by_year[y] = by_year.get(y, 0) + 1

    const_hi = prof.get("निर्वाचन क्षेत्र का नाम", m["constituency_hi"])
    row = {
        "member_id": mid,
        "name_en": m["name_en"],
        "name_hi": prof.get("नाम", m["name_hi"]),
        "constituency_hi": const_hi,
        "party_hi": prof.get("दल का नाम", m["party_hi"]),
        "photo_url": m["photo_url"],
        "neva_url": m["neva_url"],
        "father_name": prof.get("पिता का नाम", ""),
        "dob": prof.get("जन्म की तारीख", ""),
        "birthplace": prof.get("जन्म स्थान", ""),
        "email": prof.get("ईमेल", ""),
        "phone": prof.get("मोबाइल नंबर", ""),
        "caste_category": prof.get("Caste Category", ""),
        "education": prof.get("उच्चतम योग्यता", ""),
        "interests": prof.get("अभिरुचि", ""),
        "q_total_18": len(qs),
        "q_starred_18": starred,
        "q_unstarred_18": unstarred,
        "q_short_18": short_n,
        "notices_18": notices,
        "committees_18": committees,
        "q_by_year_json": json.dumps(by_year, ensure_ascii=False),
    }
    q_rows = [{
        "member_id": mid,
        "name_en": m["name_en"],
        "constituency_hi": const_hi,
        **q
    } for q in qs]
    return row, q_rows


def scrape_member_17(m):
    mid = m["member_id"]
    qs = parse_questions(mid, 17)
    starred = sum(1 for q in qs if q["q_type"] == "Starred")
    unstarred = sum(1 for q in qs if q["q_type"] == "Unstarred")
    return {
        "name_en": m["name_en"].lower().strip(),
        "name_hi": m["name_hi"].strip(),
        "q_total_17": len(qs),
        "q_starred_17": starred,
        "q_unstarred_17": unstarred,
    }


def main():
    print("1. Fetching 18th Assembly member list...")
    members_18 = parse_member_cards(18)
    print(f"   Found {len(members_18)} members in 18th Assembly.")

    print("2. Fetching 17th Assembly member list...")
    members_17 = parse_member_cards(17)
    print(f"   Found {len(members_17)} members in 17th Assembly.")

    print("3. Scraping 17th Assembly question counts (parallel)...")
    map_17 = {}
    with ThreadPoolExecutor(max_workers=12) as ex:
        futs = [ex.submit(scrape_member_17, m) for m in members_17]
        for i, f in enumerate(as_completed(futs), 1):
            res = f.result()
            if res["name_en"]:
                map_17[res["name_en"]] = res
            if i % 100 == 0:
                print(f"   17th Assembly progress: {i}/{len(members_17)}")

    print("4. Scraping 18th Assembly profiles, questions, notices & committees (parallel)...")
    activeness_rows = []
    all_questions = []
    with ThreadPoolExecutor(max_workers=12) as ex:
        futs = [ex.submit(scrape_member_18, m) for m in members_18]
        for i, f in enumerate(as_completed(futs), 1):
            row, q_rows = f.result()
            m17 = map_17.get(row["name_en"].lower().strip(), {})
            row["q_total_17"] = m17.get("q_total_17", 0)
            row["q_starred_17"] = m17.get("q_starred_17", 0)
            row["q_unstarred_17"] = m17.get("q_unstarred_17", 0)
            activeness_rows.append(row)
            all_questions.extend(q_rows)
            if i % 50 == 0 or i == len(members_18):
                print(f"   18th Assembly progress: {i}/{len(members_18)} (total questions so far: {len(all_questions)})")

    activeness_rows.sort(key=lambda r: int(r["member_id"]))

    act_path = os.path.join(OUT_DIR, "UP_NeVA_Member_Activeness.csv")
    act_fields = [
        "member_id", "name_en", "name_hi", "constituency_hi", "party_hi", "photo_url", "neva_url",
        "father_name", "dob", "birthplace", "email", "phone", "caste_category", "education", "interests",
        "q_total_18", "q_starred_18", "q_unstarred_18", "q_short_18", "notices_18", "committees_18",
        "q_by_year_json", "q_total_17", "q_starred_17", "q_unstarred_17",
    ]
    with open(act_path, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=act_fields)
        w.writeheader()
        w.writerows(activeness_rows)

    q_path = os.path.join(OUT_DIR, "UP_NeVA_Questions_18.csv")
    q_fields = ["member_id", "name_en", "constituency_hi", "q_id", "q_no", "q_type", "date", "year", "minister", "subject"]
    with open(q_path, "w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=q_fields)
        w.writeheader()
        w.writerows(all_questions)

    os.makedirs(PUBLIC_DATA, exist_ok=True)
    shutil.copy2(act_path, os.path.join(PUBLIC_DATA, "UP_NeVA_Member_Activeness.csv"))
    shutil.copy2(q_path, os.path.join(PUBLIC_DATA, "UP_NeVA_Questions_18.csv"))
    print(f"DONE! Saved {len(activeness_rows)} MLAs and {len(all_questions)} questions to {PUBLIC_DATA}")


if __name__ == "__main__":
    main()
