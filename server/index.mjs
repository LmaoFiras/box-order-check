import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAiHandler } from './ai.mjs';
import { createTeamHandler } from './team.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const teamHandler = createTeamHandler();
const aiHandler = createAiHandler({ authorize: req => teamHandler.currentUser(req) });

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm'
};

async function serveStatic(req, res) {
  if (!['GET', 'HEAD'].includes(req.method || 'GET')) {
    res.writeHead(405, { Allow: 'GET, HEAD' });
    return res.end();
  }
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url || '/', 'http://boxline.local').pathname); }
  catch { res.writeHead(400); return res.end('Bad request'); }
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  let target = path.resolve(dist, relative);
  if (!target.startsWith(dist + path.sep) && target !== path.join(dist, 'index.html')) {
    res.writeHead(403); return res.end('Forbidden');
  }
  try {
    const info = await stat(target);
    if (!info.isFile()) throw new Error('Not a file');
  } catch {
    target = path.join(dist, 'index.html');
  }
  try {
    const content = await readFile(target);
    res.writeHead(200, {
      'Content-Type': types[path.extname(target).toLowerCase()] || 'application/octet-stream',
      'Content-Length': content.length,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Cache-Control': path.basename(target) === 'index.html' ? 'no-store' : 'public, max-age=31536000, immutable'
    });
    res.end(req.method === 'HEAD' ? undefined : content);
  } catch {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Boxline has not been built yet. Run npm run build.');
  }
}

const server = createServer((req, res) => {
  aiHandler(req, res, () => teamHandler(req, res, () => serveStatic(req, res)));
});
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || '0.0.0.0';
server.listen(port, host, () => {
  process.stdout.write(`Boxline listening on http://${host}:${port}\n`);
});
