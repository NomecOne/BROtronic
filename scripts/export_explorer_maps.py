"""Export the map values of the brotronic-general code explorer as a test fixture.

The explorer (brotronic-general tools/build_explorer.py -> explorer/data.js)
decodes every map of stock 413/623 (SHA-1 b7ae88a5...) from the ROM: axis
headers (descriptor byte, count, m3_delta breakpoints) and data bytes. The
BROtronic map engine (src/maps) must give the same values; tests/maps.test.ts
compares against the file written here.

Usage (from the BROtronic checkout):
    python -I scripts/export_explorer_maps.py            # reads $BROTRONIC_GENERAL/explorer/data.js
    python -I scripts/export_explorer_maps.py --ref origin/main   # reads data.js from that git ref

BROTRONIC_GENERAL defaults to ../Brotronic-General (relative to this checkout).
Output: tests/fixtures/explorer/explorer-623-maps.json (not in expected/: that folder holds one ROM fixture per file)
"""
import argparse
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
OUT = os.path.join(REPO, 'tests', 'fixtures', 'explorer', 'explorer-623-maps.json')
STOCK_623 = 'b7ae88a5f388c076ac35a0f36fec5be4e1d27701'


def general_root():
    return os.path.abspath(os.path.join(REPO, os.environ.get('BROTRONIC_GENERAL', os.path.join('..', 'Brotronic-General'))))


def read_data_js(root, ref):
    if ref:
        out = subprocess.run(['git', '-C', root, 'show', f'{ref}:explorer/data.js'], capture_output=True, check=True)
        return out.stdout.decode('utf-8'), f'{ref}:explorer/data.js'
    path = os.path.join(root, 'explorer', 'data.js')
    with open(path, encoding='utf-8') as f:
        return f.read(), path


def parse(text):
    start = text.index('{')
    return json.loads(text[start:].rstrip().rstrip(';'))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--ref', help='git ref of brotronic-general to read explorer/data.js from (default: working tree)')
    args = ap.parse_args()
    root = general_root()
    text, src = read_data_js(root, args.ref)
    ecu = parse(text)
    if ecu['meta']['rom_sha1'] != STOCK_623:
        sys.exit(f'explorer data is for {ecu["meta"]["rom_sha1"]}, expected stock 623 {STOCK_623}')
    index = int(ecu['meta']['base']['R6E'], 16)
    maps = []
    for m in ecu['maps'].values():
        entry = int(m['index_entry'], 16)
        maps.append({
            # 1-based index number: entry word address minus the self pointer
            'no': (entry - index) // 2,
            'entry': entry,
            'header': int(m['header'], 16),
            # explorer layout: '2', '3', 'data' (same-cell lookup), 'raw' (unknown layout)
            'layout': m['layout'],
            'axes': [{'input': a['desc'], 'count': a['count'], 'raw': a['raw']} for a in m['axes']],
            'data': int(m['data'], 16),
            'values': m['values'],
            # bytes from the pointer up to the explorer's data start (for 2D/3D: the header)
            'headerBytes': m.get('header_bytes') or [],
        })
    maps.sort(key=lambda x: x['no'])
    out = {
        'generatedBy': 'scripts/export_explorer_maps.py',
        'source': src.replace(root, '$BROTRONIC_GENERAL').replace('\\', '/'),
        'romSha1': ecu['meta']['rom_sha1'],
        'note': 'Explorer layouts come from xref maps.csv; entries the code reads as axis-only (0x3563) or '
                'data-only appear there as 2D or raw. The test compares what both read from the same bytes.',
        'maps': maps,
    }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(out, f, indent=1)
        f.write('\n')
    print(f'{len(maps)} maps from {out["source"]} -> {os.path.relpath(OUT, REPO)}')


if __name__ == '__main__':
    main()
