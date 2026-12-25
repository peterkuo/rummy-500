import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { preparePreview } from './prepare-preview.mjs';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.data': 'application/octet-stream'
};

export const PREVIEW_ALLOW = /^(index\.html|offline\.html|LICENSE|manifest\.webmanifest|sitemap\.xml|[^/\\]+\.(?:js|css|json|wasm|data)|history\/(?:index\.json|v\d{3,}\.html)|(?:icons|vendor|assets)\/(?!.*\.\.)[^/\\]+\.(?:png|webp|jpg|jpeg|svg|js|wasm|data|json))$/;

export function isAllowedPreviewFile(file) {
  return !file.includes('..') && PREVIEW_ALLOW.test(file);
}

function parseArgs(argv) {
  let port = 4173;
  let host = '127.0.0.1';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--lan') {
      const next = argv[i + 1];
      if (next && !next.startsWith('-') && !/^\d+$/.test(next)) { host = next; i++; }
      else host = '0.0.0.0';
    } else if (/^\d+$/.test(arg)) {
      port = Number(arg);
    }
  }
  return { port, host };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  console.log('Preview', preparePreview());
  const { port, host } = parseArgs(process.argv.slice(2));
  createServer(async (req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    const file = path === '/' ? 'index.html' : path.slice(1);
    if (isAllowedPreviewFile(file)) {
      try {
        const data = await readFile(new URL('../' + file, import.meta.url));
        res.writeHead(200, { 'Content-Type': types[extname(file)] || 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(data);
        return;
      } catch { /* Report missing assets below. */ }
    }
    res.writeHead(404).end();
  }).listen(port, host, () => console.log('http://' + host + ':' + port));
}
