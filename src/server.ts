import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import type { Config } from './config.js';
import { dashboardToken, type Secrets } from './auth.js';
import { RiscontroError } from './errors.js';
import { Store } from './storage/store.js';
import { handle } from './api/handler.js';
import type { AggregateBindings } from './collectors/bindings.js';
export async function startServer(
  config: Config,
  store: Store,
  secrets: Secrets,
  {
    port = 4177,
    host = '127.0.0.1',
    token = dashboardToken(secrets) ?? '',
    publicOrigin,
    bindings,
  }: {
    port?: number;
    host?: string;
    token?: string;
    publicOrigin?: string;
    /** Installation capabilities, used only for the read-only health report. */
    bindings?: AggregateBindings;
  } = {},
) {
  const local = ['127.0.0.1', '::1', 'localhost'].includes(host);
  if (!local && !['0.0.0.0', '::'].includes(host))
    throw new RiscontroError(
      'CONFIG',
      'Server bind host must be loopback or an explicit wildcard.',
    );
  let publicUrl: URL | undefined;
  if (publicOrigin !== undefined) {
    try {
      publicUrl = new URL(publicOrigin);
    } catch {
      throw new RiscontroError('CONFIG', 'Invalid public origin.');
    }
    if (
      publicUrl.protocol !== 'https:' ||
      publicUrl.pathname !== '/' ||
      publicUrl.search ||
      publicUrl.hash ||
      publicUrl.username ||
      publicUrl.password ||
      publicUrl.hostname === 'localhost' ||
      ['127.0.0.1', '0.0.0.0', '[::1]'].includes(publicUrl.hostname)
    )
      throw new RiscontroError('CONFIG', 'Public origin must be an exact external HTTPS origin.');
  }
  if (!local && !publicUrl)
    throw new RiscontroError(
      'CONFIG',
      'Non-loopback listening requires an exact HTTPS public origin and a reverse proxy.',
    );
  if (token.length < 24)
    throw new RiscontroError('AUTH', 'RISCONTRO_API_TOKEN must contain at least 24 characters.');
  return listenForReports(host, port, (authority) => {
    const base = publicUrl?.origin ?? `http://${authority}`;
    try {
      const hostUrl = new URL(`http://${authority}`);
      if (
        publicUrl
          ? hostUrl.host !== publicUrl.host
          : !['localhost', '127.0.0.1', '[::1]'].includes(hostUrl.hostname)
      )
        return;
    } catch {
      return;
    }
    return {
      base,
      respond: (request) =>
        handle(request, { config, store, secrets, apiToken: token, asset, bindings }),
    };
  });
}

const files = new Map<string, Buffer<ArrayBuffer>>();
const hostedFiles = new Set([
  '/hosted.css',
  '/hosted.js',
  '/workspace.js',
  '/weekly-csv.js',
  '/sales-file.js',
  '/netlify.js',
  '/insights.js',
  '/acquisition.js',
  '/repair.js',
  '/page.css',
  '/content.js',
  '/content-csv.js',
  '/content-import.js',
  '/unzip.js',
  '/favicon.svg',
]);
export function isHostedAsset(path: string) {
  return hostedFiles.has(path);
}
// handler passes only exact allowlisted paths. Never serve arbitrary filesystem paths.
const allowed = new Set([
  '/index.html',
  '/login.html',
  '/login.js',
  '/style.css',
  '/app.js',
  '/release-review.js',
  '/reviewed-link.js',
  '/post-draft.js',
  '/watch-rules.js',
  '/watch-draft.js',
  '/growth.js',
  '/hosted.html',
  ...hostedFiles,
]);
export async function asset(path: string) {
  if (!allowed.has(path)) return new Response('Not found', { status: 404 });
  // Only cache allowlisted static assets. Do not retain private HTTP responses or rows.
  let content = files.get(path);
  if (!content) {
    content = await readFile(fileURLToPath(new URL('../web' + path, import.meta.url)));
    files.set(path, content);
  }
  const type = path.endsWith('.js')
    ? 'text/javascript'
    : path.endsWith('.css')
      ? 'text/css'
      : path.endsWith('.svg')
        ? 'image/svg+xml'
        : 'text/html';
  return new Response(content, { headers: { 'Content-Type': type + '; charset=utf-8' } });
}

const packed = new Map<string, { tag: string; br: Buffer; gzip: Buffer }>();
/** The same public file for everyone: compressed once, then confirmed with a
 * short 304. Private answers are never compressed or cached. */
export async function packedAsset(path: string, request: Request) {
  const plain = await asset(path);
  if (plain.status !== 200) return plain;
  let entry = packed.get(path);
  if (!entry) {
    const content = Buffer.from(await plain.clone().arrayBuffer());
    entry = {
      tag: createHash('sha256').update(content).digest('base64url').slice(0, 22),
      br: brotliCompressSync(content),
      gzip: gzipSync(content),
    };
    packed.set(path, entry);
  }
  const accepted = (request.headers.get('accept-encoding') ?? '')
    .split(',')
    .filter((part) => !/;\s*q=0(?:\.0*)?\s*$/.test(part))
    .map((part) => part.split(';')[0]!.trim());
  const encoding = (['br', 'gzip'] as const).find((name) => accepted.includes(name));
  const headers = new Headers(plain.headers);
  // Weak, because one tag covers every encoding of the file.
  headers.set('ETag', 'W/"' + entry.tag + '"');
  headers.set('Vary', 'Accept-Encoding');
  if (request.headers.get('if-none-match') === headers.get('ETag'))
    return new Response(null, { status: 304, headers });
  if (!encoding) return new Response(plain.body, { headers });
  headers.set('Content-Encoding', encoding);
  return new Response(new Uint8Array(entry[encoding]), { headers });
}

type ReportRoute = {
  base: string;
  hostedHooks?: boolean;
  respond: (request: Request) => Promise<Response>;
};
/** Resolve a trusted authority before reading a body. Forwarding headers
 * never choose a hostname, origin, credential or database. */
export async function listenForReports(
  host: string,
  port: number,
  resolve: (authority: string) => ReportRoute | undefined,
) {
  const server = createServer(async (req, res) => {
    try {
      const hosts = req.headersDistinct.host;
      const route = hosts?.length === 1 ? resolve(hosts[0]!) : undefined;
      const target = req.url ?? '/';
      const url = route && URL.parse(target, route.base);
      if (
        !route ||
        !url ||
        !target.startsWith('/') ||
        target.startsWith('//') ||
        url.origin !== route.base
      ) {
        res.writeHead(403, { 'Cache-Control': 'no-store' });
        res.end('Invalid host');
        return;
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const part of req) {
        size += part.length;
        if (
          size >
          (route.hostedHooks && url.pathname === '/account/totals'
            ? 131072
            : route.hostedHooks &&
                /^\/hooks\/(?:billing|(?:cal|sponsors|linkedin)\/[a-f0-9-]{36})$/.test(url.pathname)
              ? 65536
              : 8192)
        ) {
          res.writeHead(413);
          res.end('Body too large');
          req.destroy();
          return;
        }
        chunks.push(part);
      }
      const request = new Request(url, {
        method: req.method,
        headers: Object.fromEntries(
          Object.entries(req.headers).flatMap(([k, v]) =>
            v === undefined ? [] : [[k, Array.isArray(v) ? v.join(',') : v]],
          ),
        ),
        body: ['GET', 'HEAD'].includes(req.method ?? 'GET') ? undefined : Buffer.concat(chunks),
      });
      const response = await route.respond(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(req.method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      res.end('Reporting request failed. No private diagnostics are exposed.');
    }
  });
  await new Promise<void>((ready, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => ready());
  });
  return server;
}
