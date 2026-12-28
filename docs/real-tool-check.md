# Checking the downloads in the real tools

The DEFman page writes three files from the loaded ROM: a TunerPro XDF, a RomRaider ECU definition and a JSON file. Vitest (`tests/exportFormats.test.ts`) checks their structure and that the stock 623 values match the ROM bytes. It cannot start TunerPro or RomRaider, so this check is done by hand.

## What you need

- The stock 623 binary: `public/rom/413_623_466.29_stock_b7ae88a5.bin` (64 KB, SHA-1 starts `b7ae88a5`).
- TunerPro (any current version that opens XDF 1.60) and RomRaider.
- The app: run `npm run dev`, or open the deployed page.

## Make the files

1. Load the stock 623 binary in the app.
2. Open DEFman.
3. Click "Download TunerPro XDF" and "Download RomRaider XML". The files are named `<version>.xdf` and `<version>_romraider.xml`.

Addresses in both files are file offsets. For this 64 KB file the image starts at CPU address 0, so file offset = CPU address.

## What map 1 must show

Map 1 is the 5-point curve whose header is at 0xD598 (title starts `#001`).

| Item | Value |
| --- | --- |
| Header (descriptor, count) | at 0xD598, count 5 |
| Axis bytes (gaps) | 1C 1A 1B 50 48, at 0xD59A |
| Axis decoded | 23 / 51 / 77 / 104 / 184 |
| Data address | 0xD59F, 5 x u8 |
| Data raw | 0 0 4 4 2 |

Axis decoding: the top breakpoint is 256 minus the last byte (256 - 0x48 = 184), each lower one is the next one minus its own byte (184 - 0x50 = 104, 104 - 0x1B = 77, 77 - 0x1A = 51, 51 - 0x1C = 23).

The axis labels in the downloads are those breakpoints put through the input scaling (coolant temperature, x*0.75-48, marked unproven as a whole), so they read -30.75 / -9.75 / 9.75 / 30 / 90, not 23 / 51 / 77 / 104 / 184. The table description names each of them with its raw count as "formula, not checked on a car here"; a label at a value measured on a car (raw 161 = 72.75 in table `#083`) is listed separately. The table values are shown raw (scaling `x`).

## TunerPro

1. Open TunerPro, choose File > Open Bin and select the stock binary.
2. Choose File > Load definition (XDF) and select the downloaded `.xdf`.
3. The table list is grouped by category, titles start `#001`, `#002` and so on.
4. Open `#001`. Check:
   - It has 5 cells in one row, values `0 0 4 4 2`.
   - The axis has 5 labels `-30.75 -9.75 9.75 30 90`.
   - In the table properties the address is 0xD59F and the element size is 8 bit.
5. Open one 16-bit table and one 3D table (for example `#004`). Check the shape (rows x columns) against the description text and that the values look like a smooth map, not noise. Noise means a wrong address, size or byte order.
6. Open a constant and a flag item if any is listed. The flag mask must toggle a single bit.
7. Note anything TunerPro reports on load (warnings, skipped tables, a different table count).

## RomRaider

1. Add the downloaded `_romraider.xml` in the ECU definition manager (Settings > ECU Definition Manager).
2. Open the stock binary with RomRaider. It must be recognised by the ident string without a manual choice (the romid is the fixed part of the Bosch ident at the ident address).
3. Open `#001`. Check:
   - 2D table, 5 values `0 0 4 4 2`.
   - Static Y axis with the labels `-30.75 -9.75 9.75 30 90`.
   - Storage address 0xD59F.
4. Open a 3D table (`#004`): X axis is the second header axis (columns), Y axis the first (rows). Values must look smooth.
5. Open a table with a linear scaling, type a value and check that the stored byte changes to the expected one. Tables with a non-linear scaling say so in their description and do not convert back exactly.
6. Note any warnings RomRaider shows while loading.

## What to report

For each tool: loaded yes/no, table count, `#001` values and axis labels, one 3D table checked yes/no, and the exact text of any warning. A mismatch in `#001` (other values than `0 0 4 4 2`, address not 0xD59F) is a format defect: report the tool, its version and a screenshot.

## Known limits

- Axes are static label lists. The DME stores breakpoints as gaps (see above), which neither tool decodes from the file. If a tune changes the breakpoints, the labels in the downloaded file stay at the old values until a new definition is generated from the new file.
- Neither tool corrects the M3.x calibration checksum. Save through BROtronic, or fix the checksum, before burning.
