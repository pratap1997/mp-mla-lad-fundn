# Neta Tracker — full audit and improvement plan

Audit date: 2026-12-07. Scope: `neta-tracker/` (the public portal), the datasets in
the repo root, and five external reference sources. Evidence comes from reading the
code and running the dev server (`npm run dev`, desktop + 375px mobile).

---

## 1. Where the portal stands today

**Strong foundations — do not throw these away.**

- `state-data.js` is genuinely well designed. One canonical `FundRow`, a per-state
  `adapt()` function, and a `capabilities` map that says *which datasets a state
  actually has*. Sections then render "—" instead of inventing a figure. The comment
  explaining why Rajasthan's `spent` is `null` (sanction ≠ payment) is exactly the kind
  of honesty most civic dashboards lack.
- Breadth is real: UP + Rajasthan + Odisha funds, MyNeta affidavits for 31 states,
  NeVA members for 19 houses, PRS activeness, Wikipedia bios, social links.
- Bilingual (138 i18n keys), dark mode, Leaflet AC/PC maps, a local RAG assistant that
  does not require an API key.

**The honest summary of the problem:** the portal is a *data dump with a nice skin*,
not a product. It is one 28 KB HTML page, a 96 KB `app.js`, and ~20 MB of assets that
all load at once; it has no URLs, no per-member page, no works-level data, no
methodology page, and nothing that answers a citizen's actual question — *"is my MLA
doing well or badly with my money?"*

---

## 2. What the five reference sources give you

| Source | What it actually is | What to take |
| --- | --- | --- |
| **HindustanTimesLabs/mplad-spending** | One-off 2018 analysis of 15th Lok Sabha MPLADS. 510-row CSV, 38 columns, joined MoSPI funds + ADR affidavits + PRS activeness. | **The join is your product thesis, already validated by a newsroom.** Also the benchmark columns: `National.Questions.average`, `State.s.Attendance.average` — i.e. always show a figure *next to its peer average*. Fund columns worth mirroring: `Entitlement, Released, AvailablewInterest, Recommended, Sanctioned, Expenditure, ExpenditureReleasedPerc, Unspent`. |
| **vaidehi-snk/mplad-sentinel** | SIH 2026 prototype on *synthetic* data: rule + ML anomaly screening over eSAKSHI-shaped works. | **The best single idea in the whole set: the tri-state verdict — flag / clear / can't assess, where missing data never counts as a pass.** That maps perfectly onto your `capabilities` nulls. Also: "explain, don't accuse" (show the rule, the evidence, and the innocent explanation); the one-case-at-a-time review flow; `Ctrl+K` search; the Atlas map with named lenses (Risk, Money, Compliance, Duplicates, Vendors, Trends). Its rule thresholds (45-day sanction, >20pt pay-vs-progress gap, cost vs same-state peer median/MAD with ≥8 peers, split works under the tender limit) are directly runnable on your UP works file. |
| **Vonter/india-mplads-works** | Scraped MPLADS works CSV, 15.1 MB, April 2023 onward, from `164.100.68.116/mpladssbi`. ODbL-1.0. | **The highest-value data you can add today**: national MP works. Note the licence — ODbL means attribution *and* share-alike on any adapted database you publish. Its TODO (`pc_id` against the datameet 2019 PC shapefile, LGD `code`) is the join key you already have geometry for. Its viewer convention: sticky MP-name column, default sort `RECOMMENDED DATE desc`. |
| **Empowered-Indian issue #73** | Open feature request (Jun 2026) to integrate UP MLALDS into a 150-star civic dashboard. | Confirms a credible competitor wants exactly your data. It documents the live unauthenticated endpoints: `POST https://mlaladsup.in/Main/getNikayDistrictWise` and `GET /Main/getDistrictWiseHome?districtId=-1&divisionId=-1&yearId=3&seatTypeId=1&seatId=-1` (probe `yearId` 1–10), plus the same Hindi-parsing quirks you already handle. **Strategic move: publish your UP data as a versioned, documented open dataset so they consume yours instead of re-scraping.** Their model split (`mlalds_mlas` / `mlalds_financial` / `mlalds_summaries`) is a sane shape for a static JSON API too. |
| **negd.gov.in/isl/Directory/statedata/244** | **Not a NeVA page.** It is one entry in NeGD's *India Stack Local* directory: "MLALAD Application", Madhya Pradesh, built by MPSEDC, Java/SQL, on-premise. No API, no member data, no GitHub link. | Low direct value, one real lead: **MP (Madhya Pradesh) runs an MLALAD workflow system** — a target for `STATE_PORTAL_SURVEY.md`. Browse siblings via `negd.gov.in/isl/Home/statewisedata/{id}` (UP=36, MP=21, RAJ=30) and DPR/RFP documents under `/isl/resources/doctypwisedata/{n}` — RFPs often reveal a portal's data model before you scrape it. |

**Cross-cutting:** all three code repos are MPLADS; none covers MLA funds. Your UP/RAJ/ODI
MLALAD scrape is the genuinely scarce asset. Lead with it.

---

## 3. Findings

### 3.1 Data, credibility and content — the biggest gaps

1. **145,195 works are scraped and invisible.** `MLA_LADS_UP_All_Works.csv` (146 MB) and
   Odisha's 23,630 works never reach the browser. The hero counts "1,45,195 Works" that
   nobody can look at. Every reference project is built on works-level data; yours is the
   only one that *has* MLA works and doesn't show them. **This is the #1 gap.**
2. **No MP/MPLADS data at all**, despite the title "MLA & MP LAD Fund Portal" and a
   "MP & MLA Profiles" section. MPs appear only as affidavits and PRS activeness. Vonter's
   ODbL dataset closes this in a day.
3. **No derived judgement.** The table shows Allocated / Sanctioned / Spent / Remaining in
   lakhs and stops. There is no utilisation %, no rank, no peer median, no year-on-year
   delta, no "₹X crore unspent" headline. Readers cannot tell good from bad.
4. **No methodology page.** No definitions of allocated vs sanctioned vs spent, no scrape
   dates, no coverage caveats, no licence, no "how to report an error". The footer lists
   source links only; the copyright still says 2024.
5. **Stale/odd figures surface unexplained**: hero says 508 members and 2,001 fund records,
   README says 512 and 145,195 works. A reader has no way to reconcile.
6. **Names are Hindi-only in the English UI** (`app.js` fund table) while the profiles table
   is English-only — the same person is unfindable across two sections of the same page.

### 3.2 Information architecture and UX

7. **No URLs. Nothing is linkable.** No `pushState`, no `URLSearchParams`, no hash routing
   anywhere in `*.js`. You cannot share "my MLA", a filtered table, or a chart. This kills
   WhatsApp sharing, which is how civic data actually spreads in India — and it kills SEO
   (see 3.6). **This is the #2 gap.**
8. **Everything is one page.** Seven stacked sections, two tables of 50 and 120 rows, two
   maps, four charts, a BI studio and a chatbot. Reaching the activeness section takes
   ~15 scroll gestures past 120 profile rows.
9. **The map traps the page scroll.** Leaflet `scrollWheelZoom` is on, so a wheel scroll over
   the full-width map zooms the map instead of moving the page — reproduced on desktop.
10. **The map encodes nothing.** 543 PCs render in one flat blue. A choropleth that shows no
    measure is a decorative cost of 1.9 MB (and 4.7 MB for AC).
11. ~~State switcher over-promises.~~ **Wrong on re-check**: each state chip already carries
    its capabilities ("funds · 4 yr · 369 MLAs · activeness"), and `renderHeroStatsFromProfiles`
    relabels the hero for a state with no fund portal. This was already handled.
12. **The MLA "profile" is a modal.** The richest view in the app — funds, affidavit, bio,
    questions — is a transient dialog with no URL, no print view, no share.
13. **No loading or empty states.** Exactly one `aria-live` region in the entire app (the
    chatbot log). During the ~3–6 s of CSV parsing the page simply shows zeros.

### 3.3 Visual design / UI

14. The visual language is competent but generic SaaS-blue; nothing signals *government money*
    or *India*. No data-ink: no inline bars, sparklines, or rank chips in tables.
15. Tables are the only presentation of per-member data. 8 numeric columns of right-aligned
    lakh figures with no visual encoding is the hardest possible way to read a ranking.
16. Affidavit figures print as raw strings (`Rs 2,25,21,327`) — not comparable at a glance;
    criminal-case counts are bare integers with no legend for 0 vs 7.
17. Charts are the Chart.js defaults (pie of utilisation share, house doughnut). A pie of
    "utilisation share" is close to meaningless; the house doughnut answers nothing a reader
    asked.

### 3.4 Performance

18. **First load fetches 15 CSVs + a 1.9 MB GeoJSON + the GitHub-raw UP fund CSV**, all
    eagerly, before anything is interactive — measured on the dev server. Production build:
    `graphic-walker.es-*.js` **4.2 MB**, `index-*.js` 692 KB, plus ~13 MB of `data/` and
    `geo/` in `dist/`. `UP_NeVA_Questions_18.csv` alone is 3.6 MB.
19. **Graphic Walker (4.2 MB) is a tool for analysts behind a collapsed `<details>`, yet it
    is mounted at init** and its chunk is requested on page load.
20. **The UP fund CSV is fetched from `raw.githubusercontent.com`** (`state-data.js:GITHUB_RAW`).
    That is an uncached, rate-limited, third-party single point of failure on the critical path.
21. CSV parsing happens on the main thread; nothing is pre-aggregated at build time.

### 3.5 Accessibility

22. Only 53 `aria-*` attributes across a page this size, and one live region. Sorting,
    filtering, pagination and state switching announce nothing.
23. Tables lack `scope="col"`, sort state is not exposed via `aria-sort`, and the sortable
    headers are `<th>` text rather than buttons — keyboard users cannot sort.
24. 22 `innerHTML` assignments in `app.js` build rows from CSV text. Government CSVs are not
    attacker-controlled in practice, but the modal interpolates scraped Wikipedia/social
    strings — worth switching to `textContent`/`createElement` on those paths.
25. Hindi content is not marked `lang="hi"`, so screen readers read Devanagari with an English
    voice.

### 3.6 Mobile and discoverability

26. **Mobile has no navigation.** At 375px the `.nav-links` bar disappears with no hamburger,
    no bottom bar, nothing — the entire site becomes a single blind scroll. Confirmed on
    device emulation.
27. The map-layer control row overflows horizontally at 375px; the map does not re-fit bounds
    on resize, so phones open on an arbitrary crop.
28. ~~Eight-column financial tables need horizontal scrolling on a phone.~~ **Wrong on
    re-check**: below 720px `.data-table` rows already become labelled cards, and the fund
    table carries a utilisation bar. What was broken is narrower: the member page's own
    tables had no `data-label` attributes, so on a phone they rendered as bare figures with
    no column names. Fixed.
29. **SEO is structurally impossible**: one URL, one title, one description, no `og:` tags,
    no canonical, no JSON-LD, no sitemap. Nobody searching "Atul Pradhan MLA fund" will ever
    find this portal. For a civic portal this is the difference between 200 and 200,000 users.

### 3.7 Engineering

30. `app.js` is 96 KB / ~2,100 lines of imperative DOM code in one module with React, Leaflet
    and Chart.js alongside. Adding a works explorer to this will be painful.
31. No tests beyond `npm run check:states`; no CI on the portal; no error boundary — one bad
    CSV row takes the page down silently.
32. No `data/VERSION` or manifest: nothing records when each dataset was scraped.

---

## 4. Recommended plan

### P0 — credibility and reach (do these first; ~1–2 weeks)

- **P0.1 Give everything a URL.** Hash routing is enough for GitHub Pages:
  `#/state/UP`, `#/seat/ac:44`, `#/mp/<pc_id>`, `#/works?district=…&year=…`.
  Turn the MLA modal into a real route. Add per-route `<title>`/`og:` updates.
- **P0.2 Ship a Methodology & Data page.** Definitions (allocated vs released vs sanctioned vs
  spent vs committed), per-dataset scrape dates, coverage matrix by state, known caveats
  (Rajasthan publishes no expenditure; Odisha publishes recommendations only), licence
  (ODbL attribution once you ingest Vonter), and a "report an error" link. Add
  `data/manifest.json` with `{dataset, source_url, scraped_at, rows, licence}` and surface
  "Last updated" in the header.
- **P0.3 Fix the first load.** Target < 500 KB to interactive:
  - Pre-aggregate at build time into small JSONs (`totals.json`, `seats.json`,
    `state/UP/summary.json`) instead of parsing 15 CSVs in the browser.
  - Lazy-load every section's data on scroll/route (`IntersectionObserver`).
  - Mount Graphic Walker only when the `<details>` actually opens.
  - Simplify GeoJSON (mapshaper, ~2% → 1.9 MB becomes ~200 KB) and serve the AC file per state.
  - Host the UP fund CSV locally; drop the `raw.githubusercontent.com` dependency.
  - Gzip/brotli is already on GitHub Pages — but ship fewer bytes regardless.
- **P0.4 Mobile navigation + sticky name column.** A hamburger or bottom tab bar, a
  position-sticky member-name column on every table, and `map.scrollWheelZoom.disable()`
  with a "click to activate map" overlay.
- **P0.5 Honest hero.** Replace "508 / ₹9,983 Cr / 2,001" with one sentence a citizen
  understands, plus the number that matters: **"₹2,621 Cr of UP MLA funds remain unspent"**,
  with a link to how it's computed.

### P1 — make it answer the citizen's question (~2–4 weeks)

- **P1.1 Build the works explorer.** The flagship feature. Partition
  `MLA_LADS_UP_All_Works.csv` at build time into one file per seat
  (`data/works/UP/ac-44.json`, ~300 rows each) + a district index. Per-work row: name,
  type, estimated cost, sanctioned date, status, completion, DPR link. Add Vonter's
  conventions: sticky name column, default sort by recommended date desc, free-text search.
  This alone takes the portal from "another dashboard" to the only place in India where
  anyone can read an MLA's actual works list.
- **P1.2 A real member page** (not a modal), one per seat: utilisation gauge, 4-year trend,
  works list, affidavit, criminal cases, assembly questions, bio, social, share card.
  This is the page WhatsApp will carry and Google will index.
- **P1.3 Peer comparison everywhere** (HT's lesson). Every number next to its district median
  and state median, with a percentile chip. Never a bare figure.
- **P1.4 Add MPLADS** from Vonter's `csv/MPLADS.csv`, joined to the 2019 PC shapefile via
  `pc_id`, with correct ODbL attribution. The "MP" in the title becomes true.
- **P1.5 Adopt the tri-state verdict.** Render every metric as **Good / Poor / Can't assess**,
  where a missing source value is always *Can't assess*, never a pass. Your `capabilities`
  map already encodes this; let the UI show it, with a tooltip naming the source and the rule.

### P2 — the differentiator (~4–8 weeks)

- **P2.1 Anomaly flags on UP works**, borrowing Sentinel's rules and its "explain, don't
  accuse" presentation — every flag shows the rule, the evidence, and the innocent
  explanation. Runnable on your data today: duplicate works (same type, <250 m, matching
  description), split works (3+ same-type within 45 days / 1.5 km just under the tender
  limit), cost-per-unit vs same-district peers (median/MAD, ≥8 peers), works sanctioned but
  never started, and year-end sanction bursts. Label the whole section clearly as
  *statistical flags for journalists, not findings of wrongdoing*.
- **P2.2 Constituency choropleth that means something**: colour by utilisation %, unspent
  ₹/voter, or works-completed %, with a legend, a lens switcher (Money / Works / Activeness /
  Affidavits) and a "find my constituency" geolocation button.
- **P2.3 Shareable cards.** Auto-generated per-MLA PNG/OG image. This is the single cheapest
  growth lever for an Indian civic portal.
- **P2.4 Publish the open dataset + a static JSON API** (`/api/v1/…` flat files on Pages),
  documented, versioned, CC-BY/ODbL. Then tell Empowered Indian issue #73 it exists.
- **P2.5 Expand coverage** using `STATE_PORTAL_SURVEY.md` + the NeGD ISL directory
  (`/isl/Home/statewisedata/21` for Madhya Pradesh's MLALAD system, and the DPR/RFP document
  library) to find the next scrapable state.

### Engineering hygiene (alongside)

- Split `app.js` into per-section modules behind the router; keep the `state-data.js` pattern.
- `aria-sort` on sortable headers, `<th scope="col">`, real `<button>` sort controls, an
  `aria-live` status line for "showing N of M", `lang="hi"` on Devanagari text.
- Replace `innerHTML` with `textContent`/`createElement` on any path that interpolates
  scraped Wikipedia/social strings.
- Add a smoke test (Playwright): page loads, no console errors, hero totals match
  `manifest.json`, each state switch renders without error. Wire into the existing
  `.github/` workflows next to `npm run check:states`.

---

## 5. If you only do five things

1. **URLs + a real member page** — without this nothing can be shared or found.
2. **The works explorer** — your only unique asset, currently invisible.
3. **Cut first load from ~20 MB to under 1 MB** — your audience is on a phone.
4. **A methodology page and a `manifest.json`** — credibility is the product.
5. **Mobile navigation** — today the site has none below 768px.

---

## 6. Status — P0 (started 2026-12-07)

| Item | State |
| --- | --- |
| **P0.1** URLs + real member page | **Done.** `router.js` gives hash routes `#/`, `#/state/<slug>`, `#/seat/<slug>/<id>` and `#/methodology`. The detail modal is now a routed page with Back / Copy link / Print, per-route `<title>`, `og:` and canonical tags, Escape to go back, and a print stylesheet. |
| **P0.2** Methodology + manifest | **Done.** `scripts/build-manifest.mjs` writes `public/data/manifest.json` (18 datasets: source, licence, rows, file date). `#/methodology` renders the money definitions, a per-state "what is actually published" table, the dataset table and the known limits. Linked from the nav, the footer and the hero. |
| **P0.3** First load | **Mostly done.** Fund CSVs are served locally, so `raw.githubusercontent.com` is off the critical path; Graphic Walker and React (4.9 MB) load only when the analyst drawer is opened; boundary GeoJSON loads when the map scrolls into view; past affidavits, biographies and social links moved into a second wave after first paint. Main bundle 692 KB → 488 KB (158 KB gzip). **Still to do: simplify the GeoJSON** (1.9 MB and 4.7 MB → roughly 200 KB with mapshaper) and pre-aggregate the hero totals at build time. |
| **P0.4** Mobile navigation | **Done.** A menu button and dropdown panel below 820px, closing on a link, a button, Escape or a second press. Separately, the map no longer swallows the page scroll (wheel zoom turns on only once the reader clicks into it) and refits India on resize until they move it themselves. |
| **P0.5** Honest hero | **Done.** The hero leads with ₹2,621 Cr allocated but unspent and 74% funds used, over a line naming the state, its record count and its year span, with a link to the methodology page. Both figures read "—" for a state that publishes no expenditure. |

Verified in the browser at desktop width and at 375px: no console errors, a deep link
resolves on a cold load, Back restores the home view with its charts intact, and the member
page's charts render at full size (they were drawn inside a hidden element at first, which
collapsed them to a blank strip; the fix was to show the page before drawing).
