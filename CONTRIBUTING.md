# Contributing to Lemonit

Thanks for helping make a free, local-first editor better! Lemonit is
GPL-3.0-or-later and stays that way: **no paywalls, no watermark, no accounts, no
tracking.** Please keep contributions aligned with those principles.

## Ground rules

- Be kind. See [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md).
- Local-first by default. Anything that sends data off-device must be **opt-in**
  and show the user exactly what is sent.
- Bundled assets must be CC0 / public-domain / permissive, with license info in
  [`ASSETS_LICENSES.md`](ASSETS_LICENSES.md).
- New dependencies must be GPL-3.0-compatible. Run `npm run licenses` and commit
  the updated `THIRD_PARTY_LICENSES.md`.
- Patent-encumbered codecs (H.264/H.265/AAC) stay optional; always offer a
  royalty-free path.

## Setup

```bash
npm ci
npm run dev          # http://localhost:5173
```

Node 22+. The FFmpeg core is copied into `public/ffmpeg` by `postinstall`.

## Checks before you open a PR

```bash
npm run typecheck    # tsc -b --force (a plain --noEmit is a no-op here)
npm run build        # production build
npm run build:docs   # docs site (build wipes dist/docs, so run it after build)
node scripts/ci-test.mjs store editing create grade sync local queue formats safety serve photo graphs update native gpu a11y installers installsh
```

Individual suites: `npm run test:<name>` (e.g. `test:safety`, `test:formats`).
Browser acceptance probes live in `tmp-test/` (gitignored) and drive the real UI
with Puppeteer.

## Code style

- TypeScript, React function components, zustand for state. Pure logic lives in
  `src/lib/*` and is unit-tested without a DOM; engine code in `src/engine/*`.
- Every mutating project action goes through `commit` so undo works. UI/playback
  state lives outside history.
- Keep modules small and documented. Match the surrounding style; no new lint
  config without discussion.
- Accessibility is tested (`test:a11y`): use the spacing/type tokens, keep touch
  targets ≥ 44px, and don't introduce off-scale pixel values.

## Good first issues

Look for the [`good first issue`](https://github.com/lemonys-001/Lemonit/labels/good%20first%20issue)
label. Great starting points:

- A new UI translation (`public/locales/<lang>.json`) — copy `en.json`, translate,
  and add the locale to `src/lib/i18n.ts`. No build step needed.
- A new synthesised sound effect in `src/lib/sfx.ts` (CC0 by construction).
- Documentation improvements in `docs/`.
- A new export preset or layout template.

## Translations

Translation files are plain JSON in `public/locales/`. To add a language:

1. Copy `en.json` to `<code>.json` and translate the values (keep the keys).
2. Add an entry to `LOCALES` in `src/lib/i18n.ts` (set `rtl: true` for RTL scripts).
3. Run `npm run test:safety` — it checks every advertised locale has a file.

The settings panel reports coverage honestly; untranslated strings fall back to
English.

## Pull requests

- Branch from `main`, keep PRs focused, and fill in the PR template.
- Include tests for new logic. CI runs the full suite on every PR.
- By contributing, you license your contribution GPL-3.0-or-later (inbound =
  outbound; no CLA required).

## Reporting bugs & requesting features

Use the [issue templates](https://github.com/lemonys-001/Lemonit/issues/new/choose).
The in-app **Report a bug** button (Settings → About) opens a prefilled issue with
local environment info you can review and edit before submitting.
