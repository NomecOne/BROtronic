import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const BASE = '/BROtronic/';

/**
 * The book (public/book/) and the map (public/map/) are static files. The dev server's single-page fallback would answer a
 * directory URL such as /BROtronic/book/ with the app, so send it to the folder's own index page.
 * (GitHub Pages and `vite preview` already do this; the built app never touches /book/.)
 */
function bookDirectoryIndex(): Plugin {
  const rewrite = (req: { url?: string }) => {
    if (req.url && /^\/BROtronic\/(book|map)\/(\?.*)?$/.test(req.url)) req.url = req.url.replace(/\/(book|map)\//, '/$1/index.html');
  };
  return {
    name: 'book-directory-index',
    configureServer(server) { server.middlewares.use((req, _res, next) => { rewrite(req); next(); }); },
    configurePreviewServer(server) { server.middlewares.use((req, _res, next) => { rewrite(req); next(); }); },
  };
}

export default defineConfig({
  plugins: [react(), bookDirectoryIndex()],
  base: BASE,
});
