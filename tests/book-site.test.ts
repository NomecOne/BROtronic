import { existsSync, mkdirSync, mkdtempSync, writeFileSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { build, preview } from 'vite';
import { bookHref } from '../src/bookLink';

const ROOT = resolve(__dirname, '..');
/** The folder checked. BOOK_SITE_DIR points the same checks at a copy (negative control on a scratch clone). */
const SITE = process.env.BOOK_SITE_DIR ? resolve(process.env.BOOK_SITE_DIR) : join(ROOT, 'public', 'book');
const BASE = '/BROtronic/';

function walk(dir: string, rel = ''): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(dir, rel)).sort()) {
    const r = rel ? `${rel}/${name}` : name;
    if (statSync(join(dir, r)).isDirectory()) out.push(...walk(dir, r));
    else out.push(r);
  }
  return out;
}

const TEXT = /\.(html?|css|js|json|txt|svg|xml)$/i;

/** Local targets (href, src, CSS url(), @import) of one file, as paths relative to the site folder. */
function localTargets(file: string, text: string): string[] {
  const refs: string[] = [];
  // an inline script holds pieces of links, not links; what it builds is followed by the book's own browser test
  if (/\.html?$/i.test(file)) text = text.replace(/(<script\b[^>]*>)[\s\S]*?(<\/script>)/gi, '$1$2');
  if (/\.html?$/i.test(file)) {
    for (const m of text.matchAll(/\b(?:href|src)\s*=\s*"([^"]*)"/gi)) refs.push(m[1]);
    for (const m of text.matchAll(/\b(?:href|src)\s*=\s*'([^']*)'/gi)) refs.push(m[1]);
  }
  for (const m of text.matchAll(/url\(\s*['"]?([^'")\s]+)['"]?\s*\)/gi)) refs.push(m[1]);
  for (const m of text.matchAll(/@import\s+['"]([^'"]+)['"]/gi)) refs.push(m[1]);
  const out: string[] = [];
  for (const r of refs) {
    if (!r || r.startsWith('#') || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(r) || r.startsWith('data:')) continue;
    const path = decodeURIComponent(r.split('#')[0].split('?')[0]);
    if (!path) continue;
    const joined = path.startsWith('/') ? posix.normalize(path.replace(/^\/BROtronic\//, '')) : posix.join(posix.dirname(file), path);
    out.push(joined);
  }
  return out;
}

/** What a published page must not carry. A manifest next to the site may add patterns ("forbidden": [regex strings]). */
function forbidden(): { name: string; re: RegExp }[] {
  const list = [
    { name: 'drive path', re: /(?<![A-Za-z0-9])[A-Za-z]:[\\/]/ },
    { name: 'e-mail address', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/ },
    { name: 'unrendered proof marker', re: /\[P:[^\]]*\]/ },
    { name: 'private build folder', re: /book[\\/]_site/ },
  ];
  const manifest = readManifest();
  for (const p of manifest?.forbidden ?? []) list.push({ name: `manifest pattern ${p}`, re: new RegExp(p) });
  return list;
}

interface Manifest { chapters?: number; forbidden?: string[] }
function readManifest(): Manifest | null {
  const f = join(SITE, 'manifest.json');
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf-8')) as Manifest) : null;
}

describe('book site (public/book)', () => {
  const files = existsSync(SITE) ? walk(SITE) : [];

  it('has an index page', () => {
    expect(files).toContain('index.html');
  });

  it('every local link, stylesheet and image reference resolves to a file', () => {
    const missing: string[] = [];
    for (const f of files.filter(x => TEXT.test(x))) {
      for (const t of localTargets(f, readFileSync(join(SITE, f), 'utf-8'))) {
        let target = t;
        if (target.endsWith('/') || target === '') target += 'index.html';
        // A link that leaves the book folder goes to a sibling part of the site: '../' is the app
        // (index.html at the project root), '../map/' is public/map/.
        const base = target.startsWith('../') ? (target === '../index.html' ? join(SITE, '..', '..') : join(SITE, '..')) : SITE;
        const rel = target.startsWith('../') ? target.slice(3) : target;
        if (!existsSync(join(base, rel)) && !existsSync(join(base, rel, 'index.html'))) missing.push(`${f} -> ${t}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('carries no drive path, e-mail address or private marker', () => {
    const hits: string[] = [];
    for (const f of files.filter(x => TEXT.test(x))) {
      const text = readFileSync(join(SITE, f), 'utf-8');
      for (const { name, re } of forbidden()) if (re.test(text)) hits.push(`${f}: ${name}`);
    }
    expect(hits).toEqual([]);
  });

  it('loads no script or resource from the network', () => {
    const hits: string[] = [];
    for (const f of files.filter(x => /\.html?$/i.test(x))) {
      const text = readFileSync(join(SITE, f), 'utf-8');
      // the two-page reader is an inline script in every page; a script loaded from a file or the network is a hit
      const scripts = [...text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
      if (scripts.some(m => /\bsrc\s*=/i.test(m[1]))) hits.push(`${f}: script src`);
      if (/<(?:img|iframe|object|embed|video|audio|source|track|frame|base)\b/i.test(text)) hits.push(`${f}: embedded resource`);
      if (/<link\b(?![^>]*\brel\s*=\s*["']?(?:prev|next)\b)[^>]*>/i.test(text)) hits.push(`${f}: link other than prev/next`);
      if (/\b(?:href|src|action|data|poster|srcset)\s*=\s*["']?\s*(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(text)) hits.push(`${f}: reference to another host`);
      let code = scripts.map(m => m[2]).join('\n');
      if (f === 'code.html') {
        // the full-code page loads exactly one file: its own data, from its own folder
        const names = [...text.matchAll(/\bdata-code="([^"]*)"/g)].map(m => m[1]);
        const made = code.match(/createElement\('script'\)/g) ?? [];
        const from = code.match(/setAttribute\('src', wait\.getAttribute\('data-code'\)/g) ?? [];
        if (names.join() !== 'code-data.js' || !files.includes('code-data.js') || made.length !== 1 || from.length !== 1) {
          hits.push(`${f}: loads something other than its own data file`);
        }
        code = code.replace("createElement('script')", '');
      }
      if (/\bfetch\s*\(|XMLHttpRequest|\bimport\s*\(|\bimportScripts\b|WebSocket|EventSource|sendBeacon|new\s+Image\b|\.src\s*=|createElement\(\s*['"](?:script|img|iframe|link|object|embed)['"]/i.test(code)) hits.push(`${f}: network call in inline script`);
      const css = [...text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)].map(m => m[1]).join('\n') + [...text.matchAll(/\bstyle\s*=\s*"([^"]*)"/gi)].map(m => m[1]).join('\n');
      if (/@import\b|url\s*\(/i.test(css)) hits.push(`${f}: @import or url() in CSS`);
    }
    expect(hits).toEqual([]);
  });

  it('manifest chapter count (when a manifest is present) equals the chapter pages', () => {
    const m = readManifest();
    if (!m || m.chapters === undefined) return;
    const pages = files.filter(f => /^\d\d-[^/]+\.html$/.test(f) || /^\d\d-[^/]+\/index\.html$/.test(f));
    expect(pages.length).toBe(m.chapters);
  });
});

describe('book route in the built app', () => {
  it('the navigation link resolves under the /BROtronic/ base path', () => {
    expect(bookHref(BASE)).toBe('/BROtronic/book/');
    expect(bookHref('/BROtronic')).toBe('/BROtronic/book/');
    expect(bookHref('/')).toBe('/book/');
    // the link target, mapped from the base path to the public folder, is a real page
    const rel = bookHref(BASE).slice(BASE.length);
    expect(existsSync(join(ROOT, 'public', rel, 'index.html'))).toBe(true);
  });

  it('App.tsx builds the Book link from the base path helper', () => {
    const app = readFileSync(join(ROOT, 'App.tsx'), 'utf-8');
    expect(app).toContain('bookHref(import.meta.env.BASE_URL)');
  });

  it('vite build copies public/book unchanged to dist/book', async () => {
    const out = mkdtempSync(join(tmpdir(), 'brotronic-dist-'));
    try {
      await build({ root: ROOT, logLevel: 'silent', build: { outDir: out, emptyOutDir: true, minify: false, reportCompressedSize: false } });
      const src = join(ROOT, 'public', 'book');
      const names = walk(src);
      expect(names).toContain('index.html');
      for (const n of names) {
        const built = join(out, 'book', n);
        expect(existsSync(built), n).toBe(true);
        expect(readFileSync(built).equals(readFileSync(join(src, n))), n).toBe(true);
      }
      expect(walk(join(out, 'book')).sort()).toEqual(names.sort());
      // the built app page links to the book under the base path
      const js = walk(join(out, 'assets')).filter(f => f.endsWith('.js')).map(f => readFileSync(join(out, 'assets', f), 'utf-8')).join('\n');
      expect(js).toContain('/BROtronic/');
      expect(js).toContain('book/');
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 180000);
});

describe('deep links into the book', () => {
  it('the app registers no service worker and has no router that could rewrite /book/ paths', () => {
    const sources = ['App.tsx', 'index.tsx', 'index.html', 'vite.config.ts']
      .map(f => readFileSync(join(ROOT, f), 'utf-8')).join(' ');
    expect(sources).not.toMatch(/serviceWorker|workbox|BrowserRouter|HashRouter|createBrowserRouter|pushState|history\.replaceState/);
    expect(sources).not.toMatch(/appType|historyApiFallback/);
    for (const f of ['sw.js', 'service-worker.js', 'manifest.webmanifest']) expect(existsSync(join(ROOT, 'public', f)), f).toBe(false);
  });

  it('the built site serves /BROtronic/book/<page> unchanged, not the app page (preview server)', async () => {
    const out = mkdtempSync(join(tmpdir(), 'brotronic-deep-'));
    let server: Awaited<ReturnType<typeof preview>> | undefined;
    try {
      await build({ root: ROOT, logLevel: 'silent', build: { outDir: out, emptyOutDir: true, minify: false, reportCompressedSize: false } });
      // a stand-in chapter page, as the publish step would copy it
      const page = '<!DOCTYPE html><html><body><h2 id="fig-3">Figure 3</h2></body></html>';
      mkdirSync(join(out, 'book'), { recursive: true });
      writeFileSync(join(out, 'book', 'ch05.html'), page);
      server = await preview({ root: ROOT, logLevel: 'silent', build: { outDir: out }, preview: { port: 0, host: '127.0.0.1' } });
      const origin = `http://127.0.0.1:${server.httpServer.address() && (server.httpServer.address() as { port: number }).port}`;
      // the fragment never reaches the server; the path must still map to the file
      const r = await fetch(`${origin}/BROtronic/book/ch05.html`);
      expect(r.status).toBe(200);
      expect(await r.text()).toBe(page);
      const idx = await fetch(`${origin}/BROtronic/book/`);
      expect(idx.status).toBe(200);
      expect(await idx.text()).toBe(readFileSync(join(ROOT, 'public', 'book', 'index.html'), 'utf-8'));
    } finally {
      await server?.close();
      rmSync(out, { recursive: true, force: true });
    }
  }, 180000);
});
