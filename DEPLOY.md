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

`public/map/` is a copy of the explorer in brotronic-general (`explorer/index.html`, `explorer/data.js`).
Vite copies it unchanged to `dist/map/`. Update it by hand for now; issue #37 in brotronic-general will automate it.
