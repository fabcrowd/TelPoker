// Dependency-free static server for the table prototype.
// Usage: node docs/design/serve.mjs [port]   (default 4173)
// Serves docs/design/prototype/ at "/" and maps /tp.css to the shared design-system stylesheet.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = join(here, 'prototype');
const TP_CSS = join(here, 'canvas', 'project', 'tp.css');
const DEFAULT_PORT = 4173;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function resolvePath(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);
  if (clean === '/tp.css') return TP_CSS;
  const rel = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
  const full = normalize(join(ROOT, rel));
  return full === ROOT || full.startsWith(ROOT + sep) ? full : null;
}

const server = createServer(async (req, res) => {
  try {
    const file = resolvePath(req.url || '/');
    if (!file) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(body);
  } catch (err) {
    const code = err && err.code === 'ENOENT' ? 404 : 500;
    res.writeHead(code).end(code === 404 ? 'Not found' : 'Server error');
  }
});

const port = Number(process.argv[2] ?? DEFAULT_PORT);
server.listen(port, () => {
  console.log(`Serving the table prototype at http://localhost:${server.address().port}/`);
});
