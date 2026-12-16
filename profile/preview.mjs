// Local preview: shows the README in light and dark at GitHub's profile README width.
// Add ?t=6 to the address to freeze every card 6 seconds into its loop (handy for checking one moment).
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const port = Number(process.env.PORT ?? 4173);

async function page(query) {
  const readme = await fs.readFile(path.join(root, 'README.md'), 'utf8');
  // Each column pins one colour scheme, so both versions show whatever the browser is set to.
  const pin = (mode) =>
    readme.replace(/<picture><source[^>]*srcset="([^"]+)"><img src="([^"]+)"/g, (_, dark, light) => `<picture><img src="/${mode === 'dark' ? dark : light}${query}"`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Profile preview</title>
<style>
body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;display:flex;flex-wrap:wrap}
section{flex:1 1 480px;min-width:0;padding:24px;box-sizing:border-box}
.light{background:#ffffff;color:#1f2328}.dark{background:#0d1117;color:#f0f6fc}
.readme{width:846px;max-width:100%;margin:0 auto}
h2{font-size:13px;font-weight:600;margin:0 0 16px;width:846px;max-width:100%;margin-inline:auto}
p{margin:0 0 16px}img{max-width:100%;height:auto;vertical-align:middle}
</style></head><body>
<section class="dark"><h2>Dark</h2><div class="readme">${pin('dark')}</div></section>
<section class="light"><h2>Light</h2><div class="readme">${pin('light')}</div></section>
</body></html>`;
}

http
  .createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        const t = Number(url.searchParams.get('t'));
        res.end(await page(url.searchParams.has('t') && Number.isFinite(t) ? `?t=${t}` : ''));
        return;
      }
      const file = path.join(root, path.normalize(decodeURIComponent(url.pathname)));
      if (!file.startsWith(path.join(here, 'cards') + path.sep) || !file.endsWith('.svg')) throw new Error('not found');
      res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' });
      let svg = await fs.readFile(file, 'utf8');
      const t = Number(url.searchParams.get('t'));
      if (url.searchParams.has('t') && Number.isFinite(t)) {
        svg = svg.replace('</svg>', `<style>*{animation-play-state:paused!important;animation-delay:-${t}s!important}</style></svg>`);
      }
      res.end(svg);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found');
    }
  })
  .listen(port, '127.0.0.1', () => console.log(`Preview: http://localhost:${port}`));
