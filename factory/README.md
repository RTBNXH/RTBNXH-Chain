# RTBNXH Application Factory

The factory turns a **concept spec** into a **tested, packaged,
registration-ready single-file app** for the RTBNXH ecosystem. Its output
is inscribable by construction: every app it ships is one self-contained
HTML file under the protocol's decoded-payload cap of **65,536 bytes**
(`MAX_PAYLOAD_BYTES`, protocol spec §3.5).

## Run it

```bash
cd factory
NODE_PATH=~/workspace/noes-tests/node_modules node factory.js <concept.json> [--out <dir>]
```

`factory.js` itself has zero runtime dependencies; only the TEST stage
uses jsdom (from the repo's shared harness install, with an absolute-path
fallback). Default output directory: `factory/builds/<slug>/`.

## Concept spec (INTAKE input)

```json
{
  "name": "RTBNXH Pocket Drums",
  "type": "audio",                  // audio | game | tool | media
  "description": "…",
  "features": ["…"],
  "creator": "0x…40 hex…",          // creator attribution address
  "version": "1.0.0",               // optional, default 1.0.0
  "codeFile": "src/app.js",         // optional, path relative to the spec
  "bodyFile": "src/body.html",      // optional, path relative to the spec
  "endpoints": []                   // optional allowlist of network endpoints
}
```

`codeFile` is injected into the template's app-code slot and must register
`window.__APP_IMPL__ = { selftest() -> { checks: [{name, pass, detail}], stubbed: [] } }`.
`bodyFile` is injected into the `#app` mount. With no `codeFile`, the
scaffold ships the bare shell with a placeholder implementation — such a
build is labeled as shell-only by its own self-test.

## Pipeline stages

Each stage writes a record to `<out>/records/<stage>.json`, and
`<out>/status.json` tracks the run.

| Stage | What it does |
|---|---|
| INTAKE | Parses and validates the concept spec (required fields, type enum, creator address format). |
| SCAFFOLD | Instantiates `templates/app-shell.html`: stamps name/type/version/creator/description, injects body + app code. |
| BUILD | Computes the content hash, stamps it into the header comment, measures bytes. **Rejects anything over 65,536 bytes** and halts. |
| TEST | Loads the built file in jsdom: zero page errors, size cap, header comment present, content hash verifies, **zero external URLs anywhere in the file**, `window.__APP_SELFTEST__` present and passing (the app's own inner checks are recorded individually). |
| SECURITY | Named static checks: `no-eval`, `no-function-constructor`, `no-external-script-src`, `no-external-stylesheet`, `no-external-media-src`, `no-remote-resource-urls`, `no-network-calls-to-unconfigured-endpoints` (fetch/XHR/WebSocket/EventSource/sendBeacon vs the concept's declared endpoints), `no-secret-storage` (storage writes matching seed/mnemonic/private/secret/password/api-key patterns), `no-dynamic-code-import`. Any failure halts the pipeline. |
| PACKAGE | Writes `release/`: the app file, `manifest.json` (identity, hash, size, full test + security tallies), and `registration.json` — the AppRegistry payload (appId, creator, content hash, compatibility, test/security status), with `inscriptionId: null` and `status: "awaiting-inscription"`. |

### Content hash rule

The header comment carries `content-sha256`. The hash is computed over the
assembled file with the hash token replaced by the literal string
`UNSIGNED`; the shipped file then carries the resulting hash in that
field. Verification reverses the substitution and re-hashes — the TEST
stage does exactly this on every build.

## The approval law

**The pipeline stops at `READY_FOR_OWNER_APPROVAL`. The factory never
inscribes, registers, or publishes anything itself.** The manifest states
the gate in plain language, and the registration payload is inert: the
flow is *owner approves → the app is inscribed → the inscription ID is
recorded in the payload → registration is submitted naming that
inscription*. Inscription comes first; a registration record is not the
app, and the payload alone registers nothing.

## Adding templates

1. Add a single-file shell under `templates/` following the ecosystem
   conventions: everything inline, no external requests of any kind, a
   header comment with `{{NAME}} {{TYPE}} {{VERSION}} {{CREATOR}}
   {{CONTENT_SHA256}}` tokens, a `#app` mount, and the
   `window.__APP_SELFTEST__` hook that aggregates the implementation's
   checks.
2. Point `TEMPLATE_PATH` selection at it (v1 ships one template,
   `app-shell.html`; selection is by factory configuration, not by
   concept spec).
3. The template must keep the whole assembled file — template + injected
   code — comfortably under 65,536 bytes; BUILD enforces the cap
   regardless.

## Sample: RTBNXH Pocket Drums

`samples/pocket-drums/` is a complete factory run: concept spec, sources
(`src/body.html`, `src/app.js`), all six stage records, and the release
package. The app is a working 8-step drum machine — kick, snare and hat
synthesized live with Web Audio (oscillators + filtered noise, no
samples), toggleable steps, play/stop, 60–180 BPM tempo.

Its self-test verifies: the AudioContext creation path exists, each voice
function builds a node graph whose tail connects to the destination
without throwing, the step scheduler advances, and the controls exist.
Under jsdom there is no Web Audio API, so the app falls back to a minimal
stub AudioContext that implements the same node/parameter surface — the
self-test and manifest say plainly that the context was stubbed
(`selftestStubbed`). In a real browser the real `AudioContext` is used and
nothing is stubbed.

Sample build (2026-12-01 run): **14,370 bytes** of 65,536,
sha256 `b8faa865cb781b7dc06df2b2b3fdc09d41fb0c0af3f732f8d9b4409e4f6bee76`,
generic tests **7/7**, self-test inner checks **11/11**, security **9/9**,
status **READY_FOR_OWNER_APPROVAL**. Re-running the factory on the sample
concept reproduces the identical sha256.
