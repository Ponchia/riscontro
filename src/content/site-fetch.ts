import { lookup } from 'node:dns';
import { request } from 'node:https';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { classifyAddress, parseIpv4Literal } from '../selfhost/policy.js';

type Addresses = { address: string; family: number }[];
type Resolve = (host: string, done: (error: Error | null, found: Addresses) => void) => void;
/** Only for tests, which have a loopback server and their own certificates. */
export interface SiteFetchSeam {
  resolve: Resolve;
  admitted: (address: string) => boolean;
  port: number;
  ca: string;
}
// The final dot stops the resolver from trying names inside a cluster or office first.
const resolvePublic: Resolve = (host, done) =>
  lookup(host + '.', { family: 4, all: true, verbatim: true }, done);
const isPublic = (address: string) => {
  const octets = parseIpv4Literal(address);
  return octets !== undefined && classifyAddress(octets) === 'public';
};

/**
 * Reads one page from a site the owner named (ADR 0005). This is the only place
 * that opens a connection to an address outside the fixed list. It sends no key,
 * cookie or owner detail. The socket uses the very addresses that were checked,
 * so a name cannot answer with a public address first and a private one later.
 */
export function siteFetch(url: string, signal: AbortSignal, seam?: SiteFetchSeam) {
  const target = new URL(url);
  const admitted = seam?.admitted ?? isPublic;
  return new Promise<Response>((resolve, reject) => {
    // Node skips the lookup for a literal address, and with it the check.
    if (
      target.protocol !== 'https:' ||
      target.port ||
      !/^[a-z0-9.-]+\.[a-z][a-z0-9-]+$/.test(target.hostname)
    )
      return reject(new Error('refused'));
    const outgoing = request(
      {
        host: target.hostname,
        servername: target.hostname,
        port: seam?.port ?? 443,
        path: target.pathname + target.search,
        method: 'GET',
        agent: false,
        signal,
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
        maxHeaderSize: 32 * 1024,
        ...(seam ? { ca: seam.ca } : {}),
        headers: {
          Host: target.hostname,
          Accept: 'application/rss+xml, application/atom+xml, application/xml, text/html;q=0.8',
          'Accept-Encoding': 'gzip',
          'User-Agent': 'Riscontro (+https://github.com/Ponchia/riscontro)',
        },
        lookup: (host, options, done) =>
          (seam?.resolve ?? resolvePublic)(host, (error, found) => {
            const safe = !error && found.length > 0 && found.every((a) => admitted(a.address));
            if (!safe) return done(new Error('refused'), '', 4);
            if (options.all) done(null, found);
            else done(null, found[0]!.address, 4);
          }),
      },
      (incoming) => {
        const status = incoming.statusCode ?? 0;
        const headers = new Headers();
        for (const name of ['location', 'retry-after'] as const) {
          const value = incoming.headers[name];
          if (value && /^[\x20-\x7e]{1,2000}$/.test(value)) headers.set(name, value);
        }
        if (status !== 200) {
          incoming.destroy();
          return status >= 201 && status <= 599
            ? resolve(new Response(null, { status, headers }))
            : reject(new Error('refused'));
        }
        const encoding = incoming.headers['content-encoding'] ?? 'identity';
        if (encoding !== 'identity' && encoding !== 'gzip') {
          incoming.destroy();
          return reject(new Error('refused'));
        }
        // Destroying either side ends both, so a reader that stops early closes the socket.
        const body = encoding === 'gzip' ? createGunzip() : incoming;
        if (body !== incoming) {
          incoming.on('error', (error) => body.destroy(error));
          body.on('close', () => incoming.destroy());
          incoming.pipe(body as ReturnType<typeof createGunzip>);
        }
        resolve(
          new Response(Readable.toWeb(body) as ReadableStream<Uint8Array>, { status, headers }),
        );
      },
    );
    outgoing.on('error', reject);
    outgoing.end();
  });
}
