# Test log — 1.7.0 audit fixes

Every command below was run on the branch. Nothing here is a claim: the output
is what the command printed.

## Gates

```
$ npm run typecheck
tsc -b --force          # clean, no output

$ npm run build
tsc -b && vite build
PWA v1.3.0 · precache 31 entries (2016.35 KiB)
files generated: dist/sw.js, dist/workbox-c339585d.js

$ node scripts/ci-test.mjs a11y store shortcuts safety polish formats media-probe \
    export editing create grade sync local queue licenses plugins features photo \
    update native gpu installers installsh wasm
All 24 suites passed.

$ node scripts/ci-test.mjs acceptance a11y
acceptance: 31/31 passed
190 passed, 0 failed            # a11y
All 2 suites passed.
```

`npm run test:acceptance` is new. It pins the *causes* of the six P0 findings
so they cannot silently come back, and runs in the CI workflow next to `a11y`.

## Browser verification

Headless Chromium (`@sparticuz/chromium`, `tmp-test/harness.mjs`), 1440×900 and
390×844 (mobile UA + touch). Served from `dist/` with `serve`.

| Probe | Asserts | Result |
|---|---|---|
| `tmp-test/verify-p0.mjs` | #1 stacking, #3 Tab, #4 geometry, #6 CTA | **failures: none** |
| `tmp-test/verify-p02.mjs` | clean reload silent, killed tab recovers, restore works | **0 failure(s)** |
| `tmp-test/verify-p05-p06-mobile.mjs` | #5 audio sections, #6 labels, mobile overflow/Settings/CTA | **failures: none** |
| `tmp-test/verify-mp4-inspector.mjs` | MP4 keeps visual + audio controls | **PASS** |
| `tmp-test/unit-hasaudio.mjs` | container audio-track parser on real files | mp4 → `true`, silent webm → `false` |
| `tmp-test/verify-no-regress.mjs` | the audit's "do not regress" list | **failures: none** |
| `tmp-test/axe-audit.mjs` | axe-core 4.10.2, five surfaces, WCAG 2.0/2.1 AA | **0 violations, 0 critical** |

### Do-not-regress run (`verify-no-regress.mjs`)

| Behaviour | Result |
|---|---|
| Import a video and land it on the timeline | PASS (1 clip) |
| Copy / paste at the playhead | PASS (1 → 2 clips) |
| Shift+M adds a marker | PASS (0 → 1) |
| J / K / L shuttle | PASS, no error |
| Shift-click multi-select | PASS |
| Add a text clip | PASS |
| Console errors | **0** |
| Page errors | **0** |

### Measured before → after

| Metric | Before (v1.7.0) | After |
|---|---|---|
| Tab from body | `BODY → BODY`, `prevented: true` | `BODY → DIV "Seek"`, 40 stops / 40 presses |
| Shift+Tab | no movement | reverses |
| Projects + confirm z-index | both `100`, confirm `isTopmost: false` | confirm `102` > Projects `101` |
| Confirm focus | outside the dialog | `BUTTON:Cancel` |
| Settings box @1440×900 | `x=0 y=520 560×380`, not centred | `x=440 y=260 560×380`, centred |
| Settings box @390×844 | clipped off-screen | `x=12 y=169 367×506`, in viewport |
| Export CTA @1440×900 | `top 925`, bottom 959 (below fold) | `top 728`, bottom 772 |
| Export CTA @390×844 | below fold | `top 772`, bottom 816 |
| WAV inspector sections | + Transform, Perspective, Color, Mask, visual keyframes | `Trim, Speed & time, Audio, Keyframes` |
| MP4 `hasAudio` | `false` (wrong) | `true` |
| Unlabelled ranges/selects on Export | 12 | **0** |
| Clean reload | recovery banner shown | no banner |
| Killed tab | — | banner + restore works |
| Console errors | 0 | 0 |

### axe run (not a project dependency)

axe-core was fetched with `npm pack axe-core@4.10.2` into `/tmp` and read from
there by `tmp-test/axe-audit.mjs`. Nothing was added to `package.json`, so the
app's dependency-free promise is intact.

| Surface | Before | After |
|---|---|---|
| home (first run) | 0 | 0 |
| editor | 0 | 0 |
| editor + clip selected | 3 (2 critical) | **0** |
| Text panel | 4 (2 critical) | **0** |
| Export panel | 3 (2 critical) | **0** |

### Screenshots

`docs/shots/audit-1.7/`, before = the v1.7.0 build (`/tmp/dist170`,
`index-f6hOW3rs.js`), after = this branch. Pairs at `-1440` and `-390` for:
`projects`, `confirm`, `settings`, `audio-inspector`, `export`, `timeline`.

Home is **not** paired: the app restores the last project on load, so a fresh
navigation lands in the editor, not a distinct home surface. Faking that pair
would have been dishonest, so it is absent.

## What this does not cover

- Real Safari/Firefox — not tested, so not claimed.
- WebGL/WebGPU render paths — no GPU in this sandbox.
- Android APK and Electron — the CI workflows build them; I did not run them
  on a device this pass.
