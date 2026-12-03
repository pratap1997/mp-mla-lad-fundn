# State MLA-LAD portal survey

Which states publish MLA Local Area Development data in a form a scraper can
read. Surveyed 2026-12-03. The scheme is state-run with no national portal and
no common format, so each state is its own problem.

**Headline: there is no second UP.** Of the states surveyed, exactly one —
Odisha — has a public, structured, per-work feed comparable to
`mlaladsup.in`. Most states publish an allocation figure and nothing else;
several publish works only as PDFs or only in response to RTI requests.

Scope: 16 states examined. The remainder are listed as not surveyed rather
than assumed empty.

---

## Tier 1 — structured per-work data, scrapable now

| State | Portal | Mechanism | Coverage |
|---|---|---|---|
| Uttar Pradesh | `mlaladsup.in` | JSON POST endpoints (HTML-in-JSON) | **in the tracker** — 403 AC + 105 MLC, FY 2023-24 → 2026-27, 145k works, DPR PDFs |
| Rajasthan | `rdprwms.rajasthan.gov.in` | ASP.NET page methods | **in the tracker** — 200 seats, 13 FYs, 17 schemes; sanctions only, no expenditure |
| Odisha | `mlalads.odisha.gov.in` | DataTables server-side JSON | **confirmed, not yet scraped** — see below |

### Odisha — verified in a browser

`GET /MIS/MISReport/GetMLAWiseRecommendedWorkDetailsReport`

Standard DataTables query parameters (`draw`, `start`, `length`, `columns[n][…]`,
`order[n][…]`, `search[…]`) plus these filters:

| Parameter | Value |
|---|---|
| `DistrictId` | district code 344–373, or `0` for the whole state |
| `FinancialYear` | `2025` or `2026` |
| `ConstituencyId` | `0` for all |
| `MlaId` | `0` for all |
| `ExtSearch` | `""` |

**Corrected after building the scraper.** An earlier draft of this survey said
`DistrictId` was required, because a probe that omitted it came back empty.
The real cause was the response envelope: this endpoint answers in the *legacy*
DataTables format, with rows in `aaData` and the count in
`iTotalDisplayRecords`. The modern `data` and `recordsFiltered` keys are
present but always empty and zero, so reading them yields a silent, totally
empty result whatever the filters. `DistrictId=0` works fine and returns the
whole state. The column names must also match the portal's own request exactly
— the project column is `workDescription`, not `projectName` as the visible
table header suggests.

Row fields: `financialYear`, `districtName`, `constituencyName`, `fullName`
(MLA), `letterNo`, `strRecommendationDate`, `recommendationAmount` (₹ lakh),
`projectId`, `projectName`, `workStatus` (`IN PROGRESS` / `REJECTED` / …).

Verified: Khordha district, FY 2025-26 → 646 projects, ₹2,150.23 lakh.

Two caveats before building on this:

- **The per-work feed starts at 2025-26.** The portal launched in August 2025.
  Years before that exist only as a state-level annual summary at
  `/IPMS/LegacyReport` — 28 rows, 1997-98 to 2024-25, ₹4,549 Cr recommended
  and ₹3,773 Cr spent across 396,801 projects. No MLA or constituency
  breakdown for the legacy period.
- **`recommendationAmount` is a recommendation, not expenditure.** As with
  Rajasthan, this needs `spend: false` in the registry unless a sanctioned or
  spent figure turns up elsewhere on the portal. Do not map it onto `spent`.

Estimated work: one scraper, 30 districts × 2 FYs = 60 paged requests. The
smallest useful next state by a wide margin.

---

## Tier 2 — a system exists, but public access unconfirmed

Worth a direct probe before writing anything off.

| State | What exists | Why it is unresolved |
|---|---|---|
| Madhya Pradesh | "MLALAD Application" listed in the NeGD India Stack Local directory | Described as a legislator-facing proposal/tracking tool. No public URL found; may be login-only. Needs someone to find the actual host. |
| Maharashtra | **e-Samarth** portal digitising MLALAD | Reported as a Pune district pilot with per-MLA login IDs. No public works view found. ₹2,200 Cr provision for 2025-26 across 288 seats. |
| Delhi | `udd.delhi.gov.in` MLALAD section | Hundreds of paginated pages of fund-release orders and administrative approvals — as PDFs, not records. A government letter directs agencies to publish works online, so a feed may exist somewhere. |

---

## Tier 3 — allocation published, works data not online

These states run the scheme but put nothing machine-readable in public. The
realistic routes are RTI, assembly question papers, or third-party compilations.

| State | Per-MLA / year | Where works data lives |
|---|---|---|
| Karnataka (KLLADS) | ₹2 Cr (reports of ₹50 Cr/constituency demands) | No official portal found. **B.PAC** publishes constituency utilisation reports (2013-17, 2018-23); Citizen Matters publishes per-MLA breakdowns. Third-party, periodic. |
| Gujarat | ₹2.5 Cr (raised from ₹1.5 Cr) | Accounts held by **District Planning Boards**. ADR / Mahiti Adhikar Gujarat Pahel obtained 53,029 works by RTI to all boards — i.e. not online. |
| Kerala (LAC Asset Development Fund) | ₹5 Cr | Niyamasabha question answers carry per-constituency work-status tables as PDFs. Nodal agency is Finance (Nodal Centre); approvals moved to District Collectors in 2017. |
| Tamil Nadu (MLACDS) | — | `tnrd.tn.gov.in` has scheme rules and the negative list only. No works listing found. |
| Telangana / Andhra Pradesh (CDP) | ₹2.5 Cr (TG, 2021-22) | Some district Chief Planning Office pages carry constituency-wise statements (e.g. Wanaparthy, 2014-15 → 2022-23). District-by-district, inconsistent. |
| West Bengal (BEUP) | ₹50–70 lakh (sources conflict) | Scheme since 2000-01, guidelines revised 2008. Only concrete digital system found is a **Kolkata Municipal Corporation** app for MLA-wise reports — one city, not the state. |
| Assam (SUHRID / MLAADS) | — | District sites carry descriptive scheme pages, no data tables. |
| Punjab | ₹5 Cr (PRS, 2020) | No portal found. |
| Chhattisgarh | ₹2 Cr (PRS, 2020) | No portal found. |
| Haryana | — | A Haryana Engineering Works Portal tracks state works with tender status, but its link to MLA-fund works is unconfirmed. |

---

## Tier 4 — scheme discontinued

| State | Status |
|---|---|
| Bihar | The MLA/MLC Local Area Development Fund was **discontinued from 2011-12** and replaced by *Mukhya Mantri Kshetra Vikas Yojana* (per a district government page; worth confirming with the Planning Department). A "Bihar MLA fund" dataset in the UP sense may not exist. |

---

## Not surveyed

Jharkhand, Uttarakhand, Himachal Pradesh, Jammu & Kashmir, Goa, Sikkim,
Arunachal Pradesh, Manipur, Meghalaya, Mizoram, Nagaland, Tripura, Puducherry.

Together these are roughly 700 seats, mostly small assemblies. Worth a pass
only after the Tier 1 and Tier 2 states are settled.

---

## Profiles and activeness for every state, without fund portals

Fund data is the scarce thing. Legislator data is not — two national sources
cover states the fund survey writes off.

### MyNeta / ADR — affidavits, all 31 state assemblies

`myneta.info/state_assembly.php?state=<State>` lists every election a state
has, each linking to `<Slug>/index.php?action=show_winners`. Taking the newest
slug per state gives the sitting MLAs with party, declared assets,
liabilities, criminal cases and education.

`scrape_myneta_all_states.py` does the discovery and the scrape:
**3,734 MLAs across 31 states**, from Sikkim's 31 to Uttar Pradesh's 369.

Two things to know:

- The hrefs on MyNeta are written **unquoted** (`href=/Odisha2024/index.php?…`),
  so a pattern expecting quotes silently matches nothing.
- Winner counts run about 10% below each assembly's seat count (UP 369 of 403,
  Maharashtra 256 of 288). This is MyNeta's own list, not a scraping loss —
  verified by reproducing the previously committed UP export exactly, same
  369 rows and the same constituency set.

### NeVA — questions and member profiles, 19 assemblies live

The National e-Vidhan Application is one platform at `<sub>.neva.gov.in`.
`neva.gov.in` publishes the directory, which separates houses that are live
("Digital House") from those that have only signed an MoU ("Onboarded").

**Live (19 assemblies):** Assam `asla`, Bihar `bla`, Delhi `dla`, Gujarat
`gujarat`, Haryana `hrla`, Himachal Pradesh `hpvs`, Manipur `manipur`,
Meghalaya `mgla`, Mizoram `mizo`, Nagaland `nagaland`, Odisha `odisha`,
Puducherry `puddu`, Punjab `pvs`, Rajasthan `raj`, Sikkim `sikkim`,
Tamil Nadu `tnla`, Tripura `tripura`, Uttar Pradesh `upvs`,
Uttarakhand `utkh`. Councils: Bihar `blc`, UP `uplc`.

**MoU signed, not live (9):** Andhra Pradesh `apa`, Arunachal `arla`,
Chhattisgarh `chg`, J&K `Jkla`, Jharkhand `Jhla`, Karnataka `kla`,
Madhya Pradesh `mpla`, Telangana `tsla`, West Bengal `wbla`.

**Not onboarded:** Goa, Kerala, Maharashtra Assembly, Lok Sabha, Rajya Sabha.

`scrape_neva.py` generalises the UP scraper across these houses. It
discovers `AssemblyID` from the member links rather than hardcoding it
(UP uses 18, Odisha 17, Delhi 8, Rajasthan 16, Sikkim 11 — and some houses
use none at all), asks for English, and matches profile labels against
English and Indic variants. Anything it cannot map is kept verbatim in an
`extra_json` column, so an unfamiliar label shows up in the data instead of
vanishing. It verifies TLS certificates by default; `--insecure` is a
per-run opt-in rather than the global override the UP scraper used.

Verified against the house it was derived from: for Uttar Pradesh it returns
396 members and 10,004 questions — the same member ids and the same
per-member counts as `scrape_neva_up.py`, with zero differences.

All 19 live houses scraped — **2,274 members, 90,962 questions**:

| House | Members | With questions | Questions |
|---|---:|---:|---:|
| Odisha | 147 | 131 | 40,839 |
| Himachal Pradesh | 67 | 64 | 11,688 |
| Uttar Pradesh | 396 | 177 | 10,004 |
| Gujarat | 182 | 153 | 6,629 |
| Bihar | 243 | 217 | 4,741 |
| Mizoram | 40 | 26 | 4,026 |
| Tripura | 60 | 51 | 3,108 |
| Rajasthan | 199 | 167 | 2,215 |
| Meghalaya | 60 | 42 | 1,849 |
| Assam | 126 | 89 | 1,692 |
| Haryana | 90 | 71 | 1,455 |
| Punjab | 117 | 78 | 946 |
| Uttarakhand | 70 | 39 | 641 |
| Manipur | 57 | 27 | 533 |
| Delhi | 70 | 41 | 323 |
| Nagaland | 60 | 18 | 186 |
| Puducherry | 30 | 5 | 55 |
| Tamil Nadu | 228 | 9 | 32 |
| Sikkim | 32 | 0 | 0 |
| **Total** | **2,274** | **1,405** | **90,962** |

Three results are findings rather than failures, each checked rather than
assumed:

- **Tamil Nadu** publishes almost no member-level questions, and no notices
  or committees at all. Verified against the portal: a TN member who *does*
  have questions returns a populated table, and one who does not returns the
  identical 1,311-byte empty response as a UP control member. The parser is
  right; the data is not there.
- **Sikkim** publishes no questions at all, while having the most complete
  member profiles of any house.
- **Rajasthan's** profiles omit father's name (7 of 199) and education
  (3 of 199) — those labels are absent from the pages, confirmed because
  `extra_json` captured every other unmapped label and these never appear.

Nine more assemblies have signed an MoU but are not live, so they publish
nothing yet: Andhra Pradesh, Arunachal, Chhattisgarh, J&K, Jharkhand,
Karnataka, Madhya Pradesh, Telangana, West Bengal. Goa, Kerala and
Maharashtra are not onboarded at all.

One portal detail worth keeping: labels use typographic apostrophes
(`Father’s Name`), so a straight-quote lookup table silently misses the
field and drops it into `extra_json`.

## What this means for the tracker

The state registry assumed the hard part was per-state code. It isn't — the
architecture already absorbs a new state in a CSV plus a registry entry. The
hard part is that **the data mostly does not exist in public**.

Recommended order:

1. **Odisha** — scraper against the confirmed API. Adds a third state and a
   third portal pattern (DataTables), which is a good test of whether the
   adapter abstraction actually holds.
2. **Probe Tier 2** — MP, Maharashtra, Delhi. Each is one afternoon of
   looking; any one of them that opens up is worth more than all of Tier 4.
3. **Decide the Tier 3 policy.** These states will never be scraped from a
   portal. The options are to ingest third-party compilations (B.PAC, ADR)
   with clear attribution, to parse assembly-answer PDFs, or to show the state
   with allocation only and say plainly that works data is not published. The
   last is cheapest and the most honest, and the capability flags already
   support it — a state can declare `funds: true, spend: false` and the UI
   explains the gap rather than rendering an empty table.

A fourth option worth naming: the absence itself is a finding. A page listing
which states publish MLA fund data and which do not is useful civic output,
and this survey is most of it.

---

## Sources

- [MLA-LAD Fund (Wikipedia)](https://en.wikipedia.org/wiki/Member_of_Legislative_Assembly_Local_Area_Development_Fund)
- [Odisha MLALADS portal](https://mlalads.odisha.gov.in/) · [About](https://mlalads.odisha.gov.in/IPMS/AboutUs) · [Legacy report](https://mlalads.odisha.gov.in/IPMS/LegacyReport) · [MLA-wise report](https://mlalads.odisha.gov.in/IPMS/Report) · [Odisha P&C scheme page](https://pc.odisha.gov.in/schemes/mla-local-area-development-fund)
- [Odisha CM launches MLA-LAD portal (OdishaTV)](https://odishatv.in/news/odisha/odisha-cm-launches-mla-lad-web-portal-unveils-new-guidelines-for-cm-s-special-assistance-scheme-269844)
- [MLALAD Application, Madhya Pradesh (NeGD directory)](https://negd.gov.in/isl/Directory/statedata/244)
- [Maharashtra MLA development fund (Lokshahi)](https://english.lokshahi.com/latest-news/ajit-pawars-final-signature-on-mla-development-fund) · [No records of ₹2,100 Cr LAD money (Moneylife)](https://www.moneylife.in/article/maharashtra-has-no-records-of-rs2100-crore-local-area-development-scheme-money-given-to-mlas-and-mlcs/52452.html)
- [B.PAC MLA LAD fund utilisation](https://bpac.in/?p=9740) · [What MLAs may spend LAD funds on (Citizen Matters)](https://citizenmatters.in/how-to-spend-lad-funds-mla-funds/) · [KLLADS spending (Deccan Chronicle)](https://www.deccanchronicle.com/nation/current-affairs/280218/mla-funds-rs-2096-crore-spent-in-5-years-says-bpac.html)
- [32% of Gujarat MLAs' LAD funds unspent (ADR)](https://www.adrindia.org/content/report-32-mlas%E2%80%99-local-development-funds-remains-unspent-gujarat) · [Gujarat MLA fund hike (Deccan Herald)](https://www.deccanherald.com/india/gujarat/gj-mla-fund-hike-3485735)
- [Kerala ADS fund guidelines](https://www.scribd.com/document/432394915/ADS-Fund-Guidelines) · [Kerala MLA funds implementation (Onmanorama)](https://www.onmanorama.com/news/kerala/2017/10/09/shoddy-implementation-mla-funds-development-kerala.html) · [Niyamasabha answer papers](https://niyamasabha.org/codes/16kla/session_1/ans/u00094-220626-01-16.pdf)
- [Tamil Nadu MLACDS (TNRD)](https://tnrd.tn.gov.in/schemes/st_mlacds.html)
- [Telangana CDP funds released (Telangana Today)](https://telanganatoday.com/telangana-rs-382-5-crore-released-towards-cdp-funds) · [AP CDP audit, CAG 2011](https://cag.gov.in/webroot/uploads/download_audit_report/2010/Andhra_Pradesh_civil_2011_chapter_11.pdf)
- [West Bengal BEUP guidelines 2008](https://sabangcollege.ac.in/GovtOrders/42154BEUPGuideline-2008.pdf) · [BEUP (Malda district)](https://malda.gov.in/bidhayak-elaka-unnayan-prakalpa/) · [KMC BEUP app (Millennium Post)](https://www.millenniumpost.in/bengal/ekmc-20-kmcs-beup-app-to-monitor-projects-fund-usage-616383)
- [Delhi MLALAD scheme (UDD)](https://udd.delhi.gov.in/ud/mlalad-fund-guideline)
- [Bihar: MMKVY replaced MLA LAD (Munger district)](https://munger.nic.in/planning-department/)
- [Assam SUHRID / MLALAD](https://hojai.assam.gov.in/scheme-page/suhrid-scheme-mlalad-fund)
- [PRS: state-wise MLA fund allocations](https://prsindia.org/articles-by-prs-team/explained-how-mplad-scheme-works-and-how-far-its-suspension-will-help-covid-19-fight)
