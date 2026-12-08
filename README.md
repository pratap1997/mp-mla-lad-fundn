# MP/MLA-LAD Fund Scraper & Documents

Scrapers, datasets, and official portal documents for **Uttar Pradesh (UP) MLA-LAD Fund (`mlaladsup.in`)** and **Rajasthan RDPRWMS (`rdprwms.rajasthan.gov.in`)**.

## Key Datasets & Workbooks

- **`UP_MLA_LAD_Fund_YearWise.xlsx` / `.csv`** — Year-wise × MLA-wise financial summary (2023-24, 2024-25, 2025-26, 2026-27) for all 403 Vidhan Sabha MLAs and 109 Vidhan Parishad MLCs, including Opening Balance, Allocated Funds, Sanctioned Amount, Expenditure, Remaining Balance, Committed Amount, Physical Progress, and Fund Release installments.
- **`UP_MLA_Physical_Progress.csv`** — Work completion counts (proposed, sanctioned, started, not started, completed, incomplete) per MLA per year.
- **`MLA_LADS_UP_All_Works_and_Summary.xlsx`** — 145,195 individual works + 512 MLA summary (also available as compressed `MLA_LADS_UP_All_Works.csv.zip` and `MLA_LADS_UP_Summary.csv`).
- **`Rajasthan_RDPRWMS/`** — Rajasthan RDPRWMS portal scrape (2,600 MLA-LAD rows, 17 schemes, 13 years).
- **`Portal_Documents/Guidelines/`** — Official UP MLA-LADS Guidelines, Hindi/English FAQs, and Hindi Pocket Book PDFs.
- **`DPR_Atul_Pradhan_9to10Lakh/`** — 54 DPR PDFs + summary for MLA #44 Atul Pradhan (works costing 9–10 Lakhs).

## Expanding to more states

[`STATE_PORTAL_SURVEY.md`](STATE_PORTAL_SURVEY.md) records which states publish
MLA-LAD data in a scrapable form. Short version: of 16 states surveyed, only
Odisha has a public per-work feed comparable to UP's, and its API is documented
there ready to build against. Most states publish an allocation figure and
nothing else.

## Web portal (`neta-tracker/`)

A Vite static site rendering the datasets above. It is organised around a
**state registry**: each state declares an adapter that converts its source rows
into one canonical shape, plus capability flags saying which datasets it has.
Every section renders the selected state, so adding a state is a CSV plus a
registry entry — see [`neta-tracker/ADDING_A_STATE.md`](neta-tracker/ADDING_A_STATE.md).

```
npm install && npm run dev      # local preview
npm run check:states            # validate adapters, seat keys and totals
npm run build:manifest          # refresh public/data/manifest.json after a scrape
```

Every view has an address: `#/state/<slug>`, `#/seat/<slug>/<seat-key>` for one member,
and `#/methodology` for the definitions, per-state coverage and dataset manifest. Datasets
the portal serves live in `neta-tracker/public/data/`; `manifest.json` records each one's
source, licence, row count and file date, and the methodology page renders it.

## Scripts

- `scrape_up_yearwise_fund.py` — Scrapes year-wise MLA/MLC fund & physical progress data from `mlaladsup.in`.
- `run_full_scraper.py` — Scrapes all individual works for all 512 UP MLAs/MLCs.
- `download_dpr_v3.py` — Bulk DPR PDF downloader (`getDPRDetails` API, resumes from cache, URL-encodes Hindi paths).
- `download_atul_dpr.py` — Targeted DPR PDF downloader for MLA #44 Atul Pradhan (9–10 Lakh works).
- `scrape_rajasthan.py` — Scrapes Rajasthan RDPRWMS scheme/year-wise data.
- `scrape_odisha.py` — Scrapes Odisha MLALADS works (23,630 works) + legacy annual totals.
- `scrape_myneta_all_states.py` — Discovers each state's latest assembly election on MyNeta and scrapes the winners: 3,734 sitting MLAs across 31 states.
- `scrape_neva.py` — Member profiles and legislative activeness for any of the 19 live NeVA houses (`python scrape_neva.py ALL`). Supersedes `scrape_neva_up.py`, whose UP output it reproduces exactly.
- `scrape_wikipedia.py` — Fetches legislator biographies, rejecting articles that contradict the seat.
- `verify_wikipedia_bios.py` — Prunes already-scraped biographies that are about the wrong person.
