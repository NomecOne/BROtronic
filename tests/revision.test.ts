import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  dataRevisionText,
  definitionsRevisionText,
  formatRevisionDate,
  loadRevision,
  parseRevision,
  revisionFileHref,
  revisionHistoryHref,
  RevisionFooter,
} from '../src/revision';

const ROOT = resolve(__dirname, '..');
const SAMPLE = readFileSync(resolve(ROOT, 'tests/fixtures/revision-sample.json'), 'utf8');

/** A fetch that answers every request with one fixed response and records the addresses asked for. */
function fakeFetch(status: number, body: string) {
  const asked: string[] = [];
  const fetcher = (async (input: RequestInfo | URL) => {
    asked.push(String(input));
    return new Response(body, { status });
  }) as typeof fetch;
  return { fetcher, asked };
}

function render(info: ReturnType<typeof parseRevision>, base: string, showDefinitions = false): string {
  return renderToStaticMarkup(createElement(RevisionFooter, { info, base, showDefinitions }));
}

/** Fails the test on any console output of the code under test. */
function watchConsole() {
  return [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'log')].map((spy) => spy.mockImplementation(() => {}));
}

afterEach(() => vi.restoreAllMocks());

describe('revision file, format 1', () => {
  it('gives the current revision and the app part', () => {
    expect(parseRevision(SAMPLE)).toEqual({ revision: 12, date: '2026-12-23', app: { revision: 9, date: '2026-12-20' } });
  });

  it('writes the date as day, month name, year', () => {
    expect(formatRevisionDate('2026-12-23')).toBe('23 December 2026');
    expect(formatRevisionDate('2027-01-05')).toBe('5 January 2027');
    expect(formatRevisionDate('2028-02-29')).toBe('29 February 2028');
    for (const bad of ['2027-02-29', '2026-13-01', '2026-00-10', '2026-12-00', '23 December 2026', '2026-12-23T00:00:00Z', '']) {
      expect(formatRevisionDate(bad), bad).toBeNull();
    }
  });

  it('gives the texts of the footer', () => {
    const info = parseRevision(SAMPLE)!;
    expect(dataRevisionText(info)).toBe('Data revision 12, 23 December 2026');
    expect(definitionsRevisionText(info)).toBe('definitions last changed in revision 9, 20 December 2026');
  });

  it('keeps the current revision when the app part is missing or unusable', () => {
    const file = JSON.parse(SAMPLE);
    delete file.parts.app;
    const info = parseRevision(JSON.stringify(file));
    expect(info).toEqual({ revision: 12, date: '2026-12-23' });
    expect(definitionsRevisionText(info!)).toBeNull();
    delete file.parts;
    expect(parseRevision(JSON.stringify(file))).toEqual({ revision: 12, date: '2026-12-23' });
    file.parts = { app: { revision: 'nine', date: '2026-12-20' } };
    expect(parseRevision(JSON.stringify(file))).toEqual({ revision: 12, date: '2026-12-23' });
  });

  it('refuses an unknown format and unusable content', () => {
    const file = JSON.parse(SAMPLE);
    for (const format of [2, 0, '1', null, undefined]) {
      expect(parseRevision(JSON.stringify({ ...file, format })), String(format)).toBeNull();
    }
    expect(parseRevision(JSON.stringify({ ...file, revision: 0 }))).toBeNull();
    expect(parseRevision(JSON.stringify({ ...file, revision: 1.5 }))).toBeNull();
    expect(parseRevision(JSON.stringify({ ...file, revision: '12' }))).toBeNull();
    expect(parseRevision(JSON.stringify({ ...file, date: '23.12.2026' }))).toBeNull();
    expect(parseRevision(JSON.stringify({ ...file, date: undefined }))).toBeNull();
    for (const text of ['', 'null', '[]', '12', '"text"', '{', '<!doctype html><html></html>']) {
      expect(parseRevision(text), text).toBeNull();
    }
  });
});

describe('links', () => {
  it('builds the history link from the base path', () => {
    expect(revisionHistoryHref('/BROtronic/')).toBe('/BROtronic/book/revision-history.html');
    expect(revisionHistoryHref('/BROtronic')).toBe('/BROtronic/book/revision-history.html');
    expect(revisionHistoryHref('/')).toBe('/book/revision-history.html');
  });

  it('asks for the revision file next to the build', async () => {
    expect(revisionFileHref('/BROtronic/')).toBe('/BROtronic/revision.json');
    expect(revisionFileHref('/')).toBe('/revision.json');
    const { fetcher, asked } = fakeFetch(200, SAMPLE);
    expect(await loadRevision('/BROtronic/', fetcher)).toEqual({ revision: 12, date: '2026-12-23', app: { revision: 9, date: '2026-12-20' } });
    expect(asked).toEqual(['/BROtronic/revision.json']);
  });
});

describe('footer', () => {
  it('shows the revision, the date and the link (base /BROtronic/)', () => {
    const html = render(parseRevision(SAMPLE), '/BROtronic/');
    expect(html).toContain('Data revision 12, 23 December 2026');
    expect(html).toContain('href="/BROtronic/book/revision-history.html"');
    expect(html).toContain('>Revision history</a>');
    expect(html).not.toContain('definitions last changed');
  });

  it('links to /book/revision-history.html for base /', () => {
    expect(render(parseRevision(SAMPLE), '/')).toContain('href="/book/revision-history.html"');
  });

  it('adds the definitions line where it is asked for', () => {
    const html = render(parseRevision(SAMPLE), '/BROtronic/', true);
    expect(html).toContain('Data revision 12, 23 December 2026');
    expect(html).toContain('definitions last changed in revision 9, 20 December 2026');
  });

  it('shows nothing and logs nothing with no file', async () => {
    const spies = watchConsole();
    const missing = await loadRevision('/BROtronic/', fakeFetch(404, 'Not found').fetcher);
    expect(missing).toBeNull();
    expect(render(missing, '/BROtronic/', true)).toBe('');
    // the dev server answers a missing file with the app's page
    const page = await loadRevision('/BROtronic/', fakeFetch(200, '<!doctype html><html><body></body></html>').fetcher);
    expect(page).toBeNull();
    expect(render(page, '/BROtronic/', true)).toBe('');
    // no network at all
    const offline = await loadRevision('/BROtronic/', (async () => { throw new TypeError('Failed to fetch'); }) as typeof fetch);
    expect(offline).toBeNull();
    expect(render(offline, '/BROtronic/', true)).toBe('');
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });

  it('shows nothing and logs nothing with a file of an unknown format', async () => {
    const spies = watchConsole();
    const file = JSON.stringify({ ...JSON.parse(SAMPLE), format: 2 });
    const info = await loadRevision('/BROtronic/', fakeFetch(200, file).fetcher);
    expect(info).toBeNull();
    expect(render(info, '/BROtronic/', true)).toBe('');
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe('wiring', () => {
  it('the app renders the footer from the file of its own base path', () => {
    const app = readFileSync(resolve(ROOT, 'App.tsx'), 'utf8');
    expect(app).toContain('loadRevision(import.meta.env.BASE_URL)');
    expect(app).toContain('<RevisionFooter info={revision} base={import.meta.env.BASE_URL}');
  });
});
