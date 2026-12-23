import fs from 'node:fs';
import path from 'node:path';

const rootDir = path.resolve(import.meta.dirname, '..');

function resolvePort() {
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--port' && argv[i + 1] && /^\d+$/.test(argv[i + 1])) {
      return Number(argv[i + 1]);
    }
    if (arg.startsWith('--port=') && /^\d+$/.test(arg.slice(7))) {
      return Number(arg.slice(7));
    }
  }
  return Number(process.env.PORT) || 4173;
}

export default {
  root: rootDir,
  server: {
    host: '127.0.0.1',
    port: resolvePort(),
    strictPort: false,
  },
  plugins: [
    {
      name: 'cbj-preview-root-rewrite',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const rawUrl = req.url || '/';
          const qIdx = rawUrl.indexOf('?');
          const pathname = qIdx === -1 ? rawUrl : rawUrl.slice(0, qIdx);
          const query = qIdx === -1 ? '' : rawUrl.slice(qIdx);

          if (pathname === '/favicon.ico') {
            res.statusCode = 204;
            res.end();
            return;
          }
          if (pathname === '/' || pathname === '/index.html') {
            req.url = `/preview/index.html${query}`;
          } else if (
            !pathname.startsWith('/assets/') &&
            !pathname.startsWith('/preview/') &&
            !pathname.startsWith('/@') &&
            !pathname.startsWith('/node_modules/')
          ) {
            const candidate = path.join(rootDir, 'preview', pathname.replace(/^\/+/, ''));
            if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
              req.url = `/preview/${pathname.replace(/^\/+/, '')}${query}`;
            }
          }
          next();
        });
      },
    },
  ],
};
