# RTBNXH — Creator Metadata Addendum (Licence & Contact)

**Status:** Addendum to the RTBNXH Inscription Protocol v1. This document
defines three **optional** metadata fields. It does not change any rule in
v1: no inscription, collection, or token that was valid under v1 is affected,
and no consumer is required to act on these fields beyond the display rule in
§4 below. Where this addendum and v1 appear to conflict, v1 wins.

**Date:** 2026-12-01

---

## 1. Purpose

Protocol v1 §6.1 lets a collection key declare a royalty
(`royalty_bps`, `royalty_recipient`). Creators also need a standard place to
declare **licence terms** for the underlying work and a **contact** — so that
platforms can display them mechanically instead of guessing, and so that the
absence of terms is itself unambiguous.

These fields describe the creator's terms for the **underlying work** (the
app, audio, artwork, or text). They do not describe the inscription record
itself, whose ownership and transfer are governed by v1 §§4–5 as before.

## 2. Fields

The fields MAY appear on a collection key op (§6.1):

```json
{"p":"rtbnxh","op":"collection","name":"Killah Cuts Vol. 1",
 "royalty_bps":1000,"royalty_recipient":"0x1111111111111111111111111111111111111111",
 "license":"CC-BY-4.0",
 "license_terms_uri":"https://example.org/killah-cuts-license",
 "contact":"creator@example.org"}
```

| Field | Type | Cap | Meaning |
|---|---|---|---|
| `license` | string | 256 chars | The licence the creator offers for the underlying work — an SPDX-style identifier (e.g. `CC-BY-4.0`, `MIT`) or a short licence name. A URI is also acceptable here if no identifier fits. |
| `license_terms_uri` | string | 256 chars | Where the full licence text lives. A URI is a pointer, not chain data: consumers display it as declared and make no claim that its content is permanent or unchanged. |
| `contact` | string | 128 chars | A creator contact (email, URL, or handle), published on-chain exactly as inscribed. Creators should treat it as permanent and public — because it is. |

The same three fields MAY also appear on any other `rtbnxh` JSON op record
(for example a standalone work inscribed as a JSON op). Consumers resolve a
work's terms in this order: the work's own record first, then its
collection's key.

## 3. Validity and consumer handling

- All three fields are optional, independent, and free-form within their
  caps. A field that is absent, not a string, empty after trimming, or over
  its cap is treated as **not declared**; the collection or work itself
  remains fully valid (the same failure mode as an out-of-range
  `royalty_bps` under §6.1 — the declaration is void, nothing else is).
- The key inscription is immutable, so terms declared in a key are the
  terms of record for that collection. A §6.3 `meta` op cannot rewrite
  them; a creator who needs different terms declares a new collection.
- `contact` is operational metadata, not a term of any licence.

## 4. Display rule (platforms and indexers)

Consumers that display licence information MUST follow the platform rule:

- **Terms declared → display them** (identifier, terms URI, contact), labeled
  as declared by the creator in the named record.
- **No terms declared → display "no licence terms declared."** A consumer
  MUST NOT imply a licence, a rights transfer, or public-domain status from
  silence.

## 5. What these fields do not do

- Declaring a licence **does not by itself transfer copyright** in the
  underlying work, and buying an inscription **never** transfers copyright
  by itself. Ownership of the inscription record (§§4–5) and rights in the
  underlying work are separate things; these fields exist so creators can
  state the second one explicitly instead of leaving it to assumption.
- A `license_terms_uri` target is outside the chain. The protocol takes no
  position on its content, availability, or enforceability.
- Nothing in this addendum is legal advice or a legal claim about any
  particular work, licence, or jurisdiction.

## 6. Reference implementation

The reference platform (`platform/rtbnxh-inscriptions.html`) implements this
addendum: `licenseOfOp` / `licenseOfItem` / `licenseOfCollection` resolve and
validate the fields exactly as §3 specifies, collection and inscription pages
render them under the §4 display rule, and the collection-key wizard carries
the fields into the op only when the creator sets them.
