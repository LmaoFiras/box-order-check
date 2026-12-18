import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const defaultFile = fileURLToPath(new URL('./reference-specs.local.json', import.meta.url));
export function referenceMiddleware(req, res, next) {
  if ((req.url || '').split('?')[0] !== '/api/reference-specs' || req.method !== 'GET') return next();
  readFile(process.env.BOXLINE_REFERENCE_FILE || defaultFile, 'utf8')
    .then(JSON.parse).catch(() => [])
    .then(references => {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(Array.isArray(references) ? references : []));
    });
}
