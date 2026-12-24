/**
 * Data revision of the published site (app, map and book share one running number).
 *
 * The publish command of the research repository writes `public/revision.json` (format 1); nothing here writes it.
 * The app reads it at run time, with one request for `<base>revision.json`:
 *  - the file served next to the build is the one that was deployed with it, so the number shown is that deploy's;
 *  - the file lists every published item, so building it into the bundle would make the bundle bigger and would
 *    change the app's bytes with every revision, also when only the book or the map changed.
 * A missing file (deploys from before the first publish), an unreadable one or an unknown `format` gives null:
 * the app then shows nothing and logs nothing.
 */
import { createElement, type ReactElement } from 'react';

export const REVISION_FILE = 'revision.json';
/** The book's history page, next to the app: <base>book/revision-history.html. */
export const REVISION_HISTORY_PAGE = 'book/revision-history.html';
/** The only file format this build understands. */
export const REVISION_FORMAT = 1;

export interface RevisionStamp {
  revision: number;
  /** yyyy-mm-dd, as in the file. */
  date: string;
}

export interface RevisionInfo extends RevisionStamp {
  /** The app part: the last revision in which the definition data changed. Absent when the file does not give it. */
  app?: RevisionStamp;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function withSlash(base: string): string {
  return base.endsWith('/') ? base : base + '/';
}

/** Address of the revision file for a Vite base path ('/BROtronic/' in production, '/' in some previews). */
export function revisionFileHref(base: string): string {
  return withSlash(base) + REVISION_FILE;
}

/** Link to the revision history page of the book for a Vite base path. */
export function revisionHistoryHref(base: string): string {
  return withSlash(base) + REVISION_HISTORY_PAGE;
}

/** '2026-12-23' -> '23 December 2026'; null for anything that is not a real calendar date in that form. */
export function formatRevisionDate(date: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1) return null;
  if (day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return null;
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

function readStamp(value: unknown): RevisionStamp | null {
  if (typeof value !== 'object' || value === null) return null;
  const { revision, date } = value as { revision?: unknown; date?: unknown };
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) return null;
  if (typeof date !== 'string' || formatRevisionDate(date) === null) return null;
  return { revision, date };
}

/** Reads the parsed content of a revision file. Null when it is not a usable format 1 file. */
export function readRevision(value: unknown): RevisionInfo | null {
  if (typeof value !== 'object' || value === null) return null;
  const file = value as { format?: unknown; parts?: unknown };
  if (file.format !== REVISION_FORMAT) return null;
  const top = readStamp(value);
  if (!top) return null;
  const parts = typeof file.parts === 'object' && file.parts !== null ? (file.parts as { app?: unknown }) : {};
  const app = readStamp(parts.app);
  return app ? { ...top, app } : top;
}

/** Reads the text of a revision file. Null when it is not JSON or not a usable format 1 file. */
export function parseRevision(text: string): RevisionInfo | null {
  try {
    return readRevision(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * Fetches the revision file deployed with this build. Never throws and never logs: no file, a network error,
 * the dev server's page in place of the file, or an unknown format all give null.
 */
export async function loadRevision(base: string, fetcher: typeof fetch = fetch): Promise<RevisionInfo | null> {
  try {
    const response = await fetcher(revisionFileHref(base), { cache: 'no-cache' });
    if (!response.ok) return null;
    return parseRevision(await response.text());
  } catch {
    return null;
  }
}

/** "Data revision 12, 23 December 2026" */
export function dataRevisionText(info: RevisionStamp): string {
  return `Data revision ${info.revision}, ${formatRevisionDate(info.date)}`;
}

/** "definitions last changed in revision 9, 20 December 2026"; null when the file does not give the app part. */
export function definitionsRevisionText(info: RevisionInfo): string | null {
  return info.app ? `definitions last changed in revision ${info.app.revision}, ${formatRevisionDate(info.app.date)}` : null;
}

export interface RevisionFooterProps {
  info: RevisionInfo | null;
  /** Vite base path. */
  base: string;
  /** Also say when the definitions last changed (on the screen that names the definition in use). */
  showDefinitions?: boolean;
}

/** The footer line. Renders nothing without revision data. */
export function RevisionFooter({ info, base, showDefinitions }: RevisionFooterProps): ReactElement | null {
  if (!info) return null;
  const definitions = showDefinitions ? definitionsRevisionText(info) : null;
  return createElement(
    'footer',
    {
      'data-testid': 'revision-footer',
      className: 'shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1 px-6 py-1.5 border-t border-slate-900 bg-slate-950 text-[11px] text-slate-500',
    },
    createElement('span', { 'data-testid': 'revision-data' }, dataRevisionText(info)),
    definitions ? createElement('span', { 'data-testid': 'revision-definitions' }, definitions) : null,
    createElement(
      'a',
      { href: revisionHistoryHref(base), 'data-testid': 'revision-history-link', className: 'underline hover:text-slate-300' },
      'Revision history',
    ),
  );
}
