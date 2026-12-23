/** Where the book lives next to the app: <base>book/ (static files under public/book/). */
export const BOOK_DIR = 'book/';

/** Link to the book for a Vite base path ('/BROtronic/' in production, '/' in some previews). */
export function bookHref(base: string): string {
  const b = base.endsWith('/') ? base : base + '/';
  return b + BOOK_DIR;
}
