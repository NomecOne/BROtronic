# Deploying BROtronic

Site: https://nomecone.github.io/BROtronic/ (system map at `/BROtronic/map/`).

## Deploy

```
npm install
npm run deploy
```

This builds the app (`npm run build`) and pushes `dist/` to the `gh-pages` branch, dotfiles included (`.nojekyll`).
Each deploy replaces the `gh-pages` branch with a single commit without history (a forced push), authored by the project identity `NomecOne <174151272+NomecOne@users.noreply.github.com>` whichever account is active on the machine. The cached clone in `node_modules/.cache/gh-pages` does not need clearing for this.
There is no GitHub Actions workflow; deploys are always run by hand from a local checkout.

## Pages setting

In the repository settings, Pages source must be the `gh-pages` branch, folder `/ (root)`.

## System map

`public/map/` is a filtered copy of the explorer in brotronic-general (`explorer/index.html`, `data.js`, `rom.js`). Vite copies it unchanged to `dist/map/`.

Update it with the publish tool, run in brotronic-general on `main`:

```
python -I tools/publish_explorer.py          # dry run, prints the public-text hits
python -I tools/publish_explorer.py --push   # branch, commit, push and pull request in this repo
```

The tool regenerates the explorer and writes `data.js` through the public-text filter. The public-text check (`tools/public_text.py`) gates it: a hit refuses the publish. Never pass `--deploy`; deploy only from this repo, as above, after the pull request is merged.

## Definition file

`definitions/623.json` and `schema/definition.schema.json` are copied byte for byte from brotronic-general `main` (no sync script). Name the brotronic-general commit in the pull request. The app takes names, scalings, proof levels and `used` flags from this file; no scaling is hard-coded. After a copy, refresh the fixture with `python -I scripts/export_explorer_maps.py --ref origin/main`, then run `npm test` and `npm run build`. Check the published text from brotronic-general: `python -I tools/public_text.py --check <this repo>/definitions <this repo>/public/map`.

## Revision

`public/revision.json` is written only by the publish command of brotronic-general; never edit it by hand. It holds the running data revision of the site (app, map and book share one number) and its date. Vite copies it unchanged to `dist/revision.json`. The app fetches `<base>revision.json` when it starts (`src/revision.ts`) and shows "Data revision N, <date>" with a link to `book/revision-history.html` in its footer; DEFman also shows when the definitions last changed. It is read at run time, not built in, so the number shown is that of the deployed file and the app bundle does not change when only the map or the book does. Without the file, or with a `format` this build does not know, the app shows no revision line.

## Book

The book is a third static part of the site, served at `/BROtronic/book/`. `public/book/` is written only by `tools/publish_book.py` in the research repository (brotronic-general); never edit it by hand. Until the first edition is published it holds one placeholder `index.html`. Vite copies the folder unchanged to `dist/book/`. The app navigation links to it ("Book"), and the book pages link back with relative links (`../` for the app, `../map/` for the map), so they work under the `/BROtronic/` base path and from a local preview.

### Release in three steps

Who may run it: the owner, or an agent only after the owner has said go. Publishing edition 1 also waits for the editorial pass.

1. Publish the map (only if the explorer changed): run the publish tool in the research repository (see "System map"); it opens a pull request here with the filtered `public/map/`.
2. Publish the book, in the research repository:
   - `python -I tools/build_book.py --check` must pass. This is the book's own rule check, and it includes the public-text check (no wording from other people's files, no personal names, e-mail addresses or drive paths). If either fails, stop and fix the book; do not copy anything.
   - `python -I tools/publish_book.py` is a dry run: it lists the files it would copy.
   - `python -I tools/publish_book.py --apply --brotronic <path to this clone>` replaces `public/book/` in the working tree. It never commits, pushes or deploys.
   - Here: `npm test`. `tests/book-site.test.ts` checks that every link in `public/book/` resolves, that no page carries a drive path, e-mail address or unrendered marker, and that the built app serves `book/` unchanged. Then open a pull request with the new `public/book/` and merge it after review.
3. Deploy from the merged `main`: `npm run deploy` (runs the tests and the build first, then pushes `dist/` to `gh-pages`).

Check the live `/BROtronic/book/` page afterwards: the book opens, and its links to the app and the map work.

The book goes online in stages. The app only serves `public/book/` unchanged and links to it; the reader (tabs, page layout) is part of the built book pages, not of the React app. Nothing in the app rewrites or intercepts paths below `/BROtronic/book/` (no service worker, no router; `tests/book-site.test.ts` serves a deep link such as `/BROtronic/book/<page>.html` from the built app and compares it byte for byte).
