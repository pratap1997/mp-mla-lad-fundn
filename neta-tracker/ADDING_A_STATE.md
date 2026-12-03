# Adding a state

The portal renders whichever state is selected from a single set of sections.
Adding one is three steps and touches no section code.

## 1. Get the data into a CSV

Write a scraper in the repo root (see `scrape_up_yearwise_fund.py` and
`scrape_rajasthan.py` for the two shapes encountered so far: HTML-in-JSON from
an MVC endpoint, and an ASP.NET page-method API). One row per member per
financial year, at minimum:

| meaning | required |
|---|---|
| member name | yes |
| constituency | yes, unless the member has none (upper house) |
| financial year | yes |
| allocated / available funds | yes |
| sanctioned amount | yes |
| expenditure | only if the portal publishes it |
| remaining balance, district | optional |

## 2. Add an adapter and a registry entry

In [`state-data.js`](state-data.js), write an `adapt<CODE>(row)` that returns a
canonical `FundRow`, then add an entry to `STATES`.

Two things decide whether the result is correct:

**The seat key.** It must be unique per legislator and stable across years.
Prefer a number the portal already assigns (UP embeds the assembly-constituency
number in its name field; `lad-join.js` extracts it). Fall back to
`normKey(constituency)` — and use `normKey`, not `normConst`: `normConst` drops
everything outside `[a-z0-9]`, which turns every Devanagari name into `""` and
collapses the whole state into one seat.

**The capability flags.** Set a flag false when the data genuinely does not
exist. `spend: false` makes the UI show "—" for expenditure and rank by amount
sanctioned instead, which is the honest reading when a portal publishes
sanctions only — Rajasthan does. Do not map sanction onto expenditure to make a
chart render.

```js
function adaptXX(r) {
  return {
    stateCode: 'XX',
    seatKey: `ac:${normKey(r.constituency)}`,
    house: 'Vidhan Sabha',
    year: r.financial_year,
    district: (r.district || '').trim(),
    memberName: (r.mla_name || '').trim(),
    constituency: r.constituency,
    allocated: num(r.allocated_lacs),
    sanctioned: num(r.sanctioned_lacs),
    spent: numOrNull(r.expenditure_lacs),   // null if not published
    remaining: numOrNull(r.remaining_lacs),
    opening: null,
    committed: null,
    raw: r,
  };
}
```

## 3. Check it

Map the CSV in `scripts/check-states.mjs` under `LOCAL`, then:

```
npm run check:states
```

It fails if the adapter produces no rows, if the seat key collapses legislators
together, if the capability flags disagree with the data, or if totals drift
during adaptation. All three of those were real bugs caught this way.

## What you get automatically

The fund table, filters, rankings, year/house/district charts, district tree,
CSV export, hero figures, the BI studio feed and the detail modal all follow the
selected state. Sections a state has no data for explain why instead of
rendering empty.

## What still needs per-state work

- **Map colouring** — `updateIndiaMap()` colours UP and Rajasthan assembly
  seats specifically; other states draw grey.
- **Profiles** — the UP/RAJ/LS tabs are driven by `mynetaData`, which needs a
  MyNeta export per state (`scrape_myneta.py`).
- **Activeness** — only UP has a NeVA feed. Other assemblies publish questions
  in their own formats.
