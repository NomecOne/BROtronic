# BROtronic

BROtronic is a tuning suite and live system map for the Bosch Motronic M3.3 and M3.3.1 engine computers (DMEs) used in BMW cars. The first target is part number 0261200413, software version 623. Other versions come after that one is solid.

You load a ROM file (the dump read from the DME chip). The app finds the maps and constants in it, such as fuel, ignition and rev limit, and shows them in readable form. The DEFMAN page shows the definition the app wrote from your file and lets you download it for TunerPro, RomRaider or as JSON. The system map shows how the parts of the DME program fit together: which routine reads which sensor, which tables it uses and what it drives.

## Live links

- App: https://nomecone.github.io/BROtronic/
- System map: https://nomecone.github.io/BROtronic/map/
- Book: https://nomecone.github.io/BROtronic/book/ (a placeholder page until the first edition is published; also linked as "Book" in the app navigation)

## Run it on your PC

You need Node.js installed.

```
npm install
npm run dev
```

Open the address that `npm run dev` prints. Your ROM file stays on your PC; nothing is uploaded.

## Tests

```
npm test
```

Vitest runs 457 tests: ROM parsing, the map engine, definition generation, the download formats and edit safety. Some of them compare against brotronic-general (the explorer fixture and the knowledge file). Set `BROTRONIC_GENERAL` to your brotronic-general checkout so none of them is skipped; the default is `../Brotronic-General` next to this folder. `python -I scripts/export_explorer_maps.py --ref origin/main` rewrites `tests/fixtures/explorer/explorer-623-maps.json`.

## Publish a new version

```
npm run deploy
```

This builds the app and pushes the result to the `gh-pages` branch, which GitHub Pages serves. There are no automatic builds; deploying is always done by hand. Details are in `DEPLOY.md`.

## How sure are we? (proof levels)

Every fact in the app carries a proof level, from least to most certain: unproven, disasm-confirmed (seen in the disassembled code), sim-confirmed (reproduced in the emulator), car-confirmed (checked on a real car). Do not treat an unproven value as fact.

Some formulas were checked at a few values only. The temperature formula is the first: it is unproven as a whole and was checked on a car at three points. The app and the downloads show the result with its raw count, give the car-confirmed level to those points alone and mark every other value "formula, not checked on a car here".

## Research

The reverse-engineering notes, tools and evidence live in a separate private repository. Only the app and stock ROMs are public. BMW and Bosch documents and files posted by other people are not copied here.

## Licence

Licence to be chosen by the owner. Until then, no licence is granted.
