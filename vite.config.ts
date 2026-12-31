import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Project data must only be exposed by the path-checked API, never Vite's static server.
const protectLocalFiles: Plugin = {
  name: 'protect-local-files',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      let pathname: string;
      try {
        pathname = decodeURIComponent((req.url || '').split('?')[0])
          .replaceAll('\\', '/')
          .toLowerCase();
      } catch {
        res.statusCode = 400;
        res.end('Bad path');
        return;
      }
      // API traffic is handled by the backend proxy, not by Vite's static server.
      if (pathname === '/api' || pathname.startsWith('/api/')) {
        next();
        return;
      }
      if (/(^|\/)(studio-data|\.venv|backend|engines|plugins|tests|docs)(\/|$)/.test(pathname)) {
        res.statusCode = 403;
        res.end('Forbidden');
        return;
      }
      next();
    });
  },
};

export default defineConfig({
  plugins: [protectLocalFiles, react()],
  root: '.',
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    watch: { ignored: ['**/studio-data/**', '**/.venv/**'] },
    proxy: { '/api': 'http://127.0.0.1:8765' },
  },
  // Monaco and its language service, PDF, and Three.js load on demand. Apply explicit,
  // separately reviewed entry/lazy-module limits in scripts/check-bundle.mjs.
  build: { outDir: 'dist', chunkSizeWarningLimit: 3600 },
});
