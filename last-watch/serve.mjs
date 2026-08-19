// TOYBOX: LAST WATCH — local static server. Pure Node, zero deps.
//   node last-watch/serve.mjs [port]      (default 8322)
//
// Roots at the WORKSPACE (this file's parent's parent-relative root): the
// game page and the shared assets/ both live one level above last-watch/.
// ⚠️ ROOT is built with fileURLToPath, never URL.pathname — the workspace
// path contains a space ("New folder") and pathname 404s everything while
// the server looks healthy. This exact bug has burned sessions before.
import { createServer } from 'http';
import { readFile } from 'fs/promises';
import { extname, join, normalize } from 'path';
import { fileURLToPath } from 'url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = parseInt(process.argv[2] || '8322', 10);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.glb': 'model/gltf-binary',      // without this, GLTFLoader gets octet-stream
  '.gltf': 'model/gltf+json',
  '.wasm': 'application/wasm',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.mp4': 'video/mp4',
  '.css': 'text/css',
};
// stale JS/HTML from heuristic caching breaks the game after updates: code
// always revalidates; big assets may cache briefly (same policy as serve.ps1)
const NO_CACHE = new Set(['.html', '.js', '.mjs', '.json', '.css']);

createServer(async (req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const full = normalize(join(ROOT, urlPath === '/' ? '/last-watch.html' : urlPath));
    if (!full.startsWith(normalize(ROOT))) { res.writeHead(404); res.end(); return; } // traversal guard
    const body = await readFile(full);
    const ext = extname(full).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': NO_CACHE.has(ext) ? 'no-cache' : 'max-age=60',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(body);
  } catch {
    res.writeHead(404); res.end('not found');
  }
}).listen(PORT, () => {
  console.log(`LAST WATCH serving ${ROOT} on http://localhost:${PORT}/last-watch.html`);
});
