# Deploying BROtronic

Site: https://nomecone.github.io/BROtronic/ (system map at `/BROtronic/map/`).

## Deploy

```
npm install
npm run deploy
```

This builds the app (`npm run build`) and pushes `dist/` to the `gh-pages` branch, dotfiles included (`.nojekyll`).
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
