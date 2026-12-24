import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { WEB_URL } from '../../playwright.config';

const API_PORT = Number(process.env.E2E_API_PORT ?? 3100);
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

/** The service worker exists only in a production build (the Vite dev server used by other tests has none). */
export function buildApp(outDir: string): string {
  if (!fs.existsSync(path.join(outDir, 'sw.js')))
    execFileSync(
      'pnpm',
      ['--filter', '@gvs/web', 'exec', 'vite', 'build', '--outDir', outDir, '--emptyOutDir'],
      { stdio: 'inherit' },
    );
  return outDir;
}

/**
 * Production-like origin: static build plus /api proxy (what Caddy does). `stop()` really takes the server away, so
 * "offline" does not depend on a browser's emulation of it.
 */
export async function startPwaServer(distDir: string) {
  let loseAnswers = 0;
  const files = new Map<string, { status: number; type: string; body: Buffer }>();
  const requests: string[] = [];

  const handler: http.RequestListener = (req, res) => {
    const url = new URL(req.url!, 'http://localhost');
    if (!url.pathname.startsWith('/api/')) {
      const wanted = path.join(distDir, path.normalize(url.pathname));
      const file =
        wanted.startsWith(distDir) && fs.existsSync(wanted) && fs.statSync(wanted).isFile()
          ? wanted
          : path.join(distDir, 'index.html');
      res.setHeader('Content-Type', TYPES[path.extname(file)] ?? 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-store'); // only the service worker may make this work offline
      fs.createReadStream(file).pipe(res);
      return;
    }
    requests.push(`${req.method} ${url.pathname}`);
    const fixed = files.get(url.pathname);
    if (fixed) {
      res.writeHead(fixed.status, { 'Content-Type': fixed.type }).end(fixed.body);
      return;
    }
    const proxied = http.request(
      {
        host: 'localhost',
        port: API_PORT,
        method: req.method,
        path: req.url,
        // The API knows the dev server's origin; this server stands in for it.
        headers: { ...req.headers, ...(req.headers.origin ? { origin: WEB_URL } : {}) },
      },
      (answer) => {
        if (loseAnswers > 0 && url.pathname === '/api/sync/push') {
          loseAnswers -= 1;
          answer.resume().on('end', () => res.destroy()); // processed, but the device never hears of it
          return;
        }
        res.writeHead(answer.statusCode!, answer.headers);
        answer.pipe(res);
      },
    );
    proxied.on('error', () => res.writeHead(502).end());
    req.pipe(proxied);
  };

  let server = http.createServer(handler);
  const listen = (port: number) =>
    new Promise<void>((resolve, reject) =>
      server.once('error', reject).listen(port, 'localhost', () => resolve()),
    );
  await listen(0);
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://localhost:${port}`,
    requests,
    /** The API handles the next `n` uploads, but their answers get lost on the way back. */
    loseUploadAnswers: (n: number) => void (loseAnswers = n),
    /** Answers this path itself, so that no test depends on an external media source. */
    serve: (pathname: string, status: number, type: string, body: Buffer) =>
      void files.set(pathname, { status, type, body }),
    async stop() {
      if (!server.listening) return;
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    },
    async start() {
      if (server.listening) return;
      server = http.createServer(handler);
      await listen(port);
    },
  };
}
export type PwaServer = Awaited<ReturnType<typeof startPwaServer>>;
