# Phase 6 — WS4 / WS6 / WS7: Creator Layer + AI Command Center

**Date:** 2026-12-01 · **Scope:** creator pages + marketplace polish (WS4),
licensing vs ownership (WS6), read-only owner command center (WS7).
The name is RTBNXH throughout.

---

## 1. What was delivered

| Piece | File(s) | Notes |
|---|---|---|
| Creator view | `platform/rtbnxh-inscriptions.html` (`deriveCreatorProfile`, `openCreator`, `view-creator`) | Detail-style view reached from creator addresses in the inscription, collection, and token views. Not a nav tab — the nav stays at 13, per the harness invariant. |
| Marketplace search/filter/sort | same file (`filterListings`, `MARKET_KIND_GROUPS`, market controls) | Client-side over the data layer; defaults reproduce the previous rendering exactly. |
| Licence rendering + explainer | same file (`licenseOfOp`, `licenseOfItem`, `licenseOfCollection`, `licenseHtml`) + Collections explainer panel + wizard fields | Terms shown when declared; "No licence terms declared" when not. |
| Creator metadata schema | `protocol/RTBNXH-CREATOR-METADATA-ADDENDUM.md` | New addendum document. The ratified spec v1 text was **not** edited. |
| Command center | `platform/rtbnxh-command-center.html` | Single file, zero external resources, GET-only. |
| Snapshot generator | `platform/build-command-center-snapshot.cjs` | Regenerates the command center's embedded factory + roster snapshots; fails loudly if a cited evidence file is missing. |
| Tests | `platform/test-harness.cjs` (extended), `platform/test-command-center.cjs` (new) | See §3. |
| Platform notes | `platform/README.md` | Phase 6 section added. |

The platform file was backed up before editing
(`rtbnxh-inscriptions.html.bak-20261201-ws467`, local only).

## 2. Honest-data rules applied

1. **Everything on a creator page is derived, never stored.** Created works,
   apps, collections, deployed tokens, current ownership, and listings are
   computed from the same data layer the rest of the platform reads
   (indexer records live, sample records otherwise — labeled either way).
2. **Royalty earnings are NOT derivable, and the page says so.** The data
   layer carries declared royalty terms and active listings; it carries no
   settled-sale records. The creator page therefore shows:
   - declared terms per collection (from the key op / member records),
   - the §8.2 settlement computation applied to active listings at asking
     price, labeled **"computed, not settled"** (sample data check: the two
     listings naming the sample creator as recipient total exactly
     0.133 ETH at asking — 0.008 + 0.125),
   - and "Royalty actually earned: **Not derivable from available data**."
   No figure is estimated, projected, or blended.
3. **Licence silence means no terms.** A work or collection with no declared
   `license` fields renders "No licence terms declared"; the platform never
   implies a licence, a rights transfer, or public-domain status. Declared
   terms are labeled with the record they came from (the work's own record
   or its collection key).
4. **The command center labels every panel's provenance**: live read (with
   read time), embedded snapshot (with generation/capture time and source),
   or unavailable (with the reason). The ops panel infers nothing from a
   silent service. The roster is a snapshot and says so; it does not
   refresh itself.
5. **The command center cannot act.** It contains no form, no non-GET
   request, no signing or sending path. Approvals are displayed with links
   to where they are actually decided — never performed.

## 3. Test evidence (executed 2026-12-01)

- **Platform harness** (`platform/test-harness.cjs`): **186 passed,
  0 failed** — the 146-check pre-existing baseline intact, plus 40 new
  Phase 6 checks:
  - WS4 creator derivation (11): full attribution on the sample set
    (8 created / 2 apps / 2 collections / 2 tokens / 5 owned / 2 royalty
    listings), exact at-asking total (133000000000000000 wei), earnings
    honestly `null`, empty profile for an unknown address, view rendering,
    creator-link navigation, nav still 13 tabs.
  - WS6 licence (10): null terms on undeclared works, explainer present,
    key-op fields parsed, member inheritance via `;parent=`, collection
    detail rendering, wizard carries `license` only when set and omits
    all three fields when unset.
  - WS4 market filter (15): exact listing sets for text/number search,
    each content type, collection and `(no collection)` filters, exact
    price/number sort orders, UI no-match state ("No matches in indexed
    data") and its clearing, control wiring.
  - Zero page script errors after all interactions.
- **Command-center harness** (`platform/test-command-center.cjs`):
  **27 passed, 0 failed**:
  - Static no-execution scan (9): no forms, no submit, no XHR/beacon/
    WebSocket, no non-GET method anywhere, no external resources, the
    read-only declaration present.
  - Sources-failing runtime (10): queue renders all 9 decisions incl. the
    six required ones, each stating what it blocks; ops panel confesses
    unavailability; factory falls back to the labeled snapshot showing the
    real Pocket Drums record at READY_FOR_OWNER_APPROVAL; roster renders
    with its generation label; every fetch recorded was a GET.
  - Fixture runtime (6): live ops status/incidents/report render from
    fixture responses; factory renders the live-read record (not the
    snapshot) with the factory's 7/7 test count.
  - Not-configured state (1) + zero page errors in both runtimes (2).

## 4. What could NOT be derived (listed, not hidden)

- **Recorded royalty earnings, per creator or in total** — no settled-sale
  records exist in the data layer (platform or indexer record shape). The
  creator page reports this as not derivable rather than substituting
  at-asking computations.
- **Settled-sale history of any kind** — listings are active asks; there is
  no sales ledger to sum, chart, or rank by.
- **Licence terms for member-grouped (keyless) collections** — with no key
  inscription in the data set there is no record that could carry terms;
  such collections render "No licence terms declared," which describes the
  data set, not necessarily the creator's intent.
- **Live ops-center data from a page opened off-host** — the ops center
  binds 127.0.0.1:8790; a command-center page opened anywhere that cannot
  reach it gets the unavailable state, by design.
- **Factory records beyond the configured set** — a browser page cannot
  enumerate `factory/samples/`; the ledger reads the record sets listed in
  `CC_CONFIG.factoryRecords` (currently the one shipped sample) and falls
  back to the embedded snapshot otherwise. New factory apps join the board
  by adding their record paths to that list.
- **Roster freshness** — the roster snapshot is generated, not live; its
  truth is as of its `generatedAt` stamp. Regenerate with
  `node platform/build-command-center-snapshot.cjs` (which re-verifies
  every cited evidence file first).
