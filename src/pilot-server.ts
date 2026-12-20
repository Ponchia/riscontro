import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { handle, type ApiData } from './api/handler.js';
import { RiscontroError } from './errors.js';
import { dashboardKey, installationId, openInstallation } from './installation.js';
import { asset, listenForReports } from './server.js';
import { privateJson } from './private-input.js';

type Route = { dir: string; origin: string; token: string };

async function routes(root: string, manifest: string, inspect: boolean) {
  const parent = await realpath(root);
  const input = await privateJson(manifest, 512 * 1024);
  if (!Array.isArray(input) || !input.length || input.length > 1000)
    throw new RiscontroError('CONFIG', 'Use a JSON array with 1–1,000 explicit pilot routes.');
  const result = new Map<string, Route>();
  const ids = new Set<string>(),
    keys = new Set<string>();
  for (const [index, row] of input.entries()) {
    if (
      !row ||
      !installationId(row.id) ||
      typeof row.origin !== 'string' ||
      Object.keys(row).length !== 2 ||
      row.origin.length > 261 ||
      !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(
        row.origin,
      )
    )
      throw new RiscontroError(
        'CONFIG',
        `Route ${index} requires an installation slug and an exact lowercase HTTPS origin without port or path.`,
      );
    const host = new URL(row.origin).hostname;
    if (row.origin !== 'https://' + host || host.endsWith('.localhost'))
      throw new RiscontroError('CONFIG', `Invalid public origin at route ${index}.`);
    if (result.has(host) || ids.has(row.id))
      throw new RiscontroError('CONFLICT', `Duplicate host or installation at route ${index}.`);
    const dir = join(parent, row.id);
    let token: string;
    try {
      token = await dashboardKey(dir);
      if (inspect) {
        const { store } = await openInstallation(dir);
        store.driver.close?.();
      }
    } catch {
      throw new RiscontroError(
        'CONFIG',
        `Check the private files, permissions and registered configuration for route ${index}.`,
      );
    }
    if (keys.has(token))
      throw new RiscontroError(
        'CONFLICT',
        `Repeated dashboard credential at route ${index}. Use a fresh key per installation.`,
      );
    keys.add(token);
    ids.add(row.id);
    result.set(host, { dir, origin: row.origin, token });
  }
  return result;
}

export async function checkPilot(root: string, manifest: string) {
  const verified = await routes(root, manifest, true);
  return { installations: verified.size, checked: true };
}

function unavailable() {
  return Response.json(
    {
      error: {
        code: 'UNAVAILABLE',
        message: 'Private dashboard temporarily unavailable. Try again shortly.',
      },
    },
    {
      status: 503,
      headers: {
        'Cache-Control': 'no-store',
        'Retry-After': '2',
        'X-Content-Type-Options': 'nosniff',
      },
    },
  );
}

/** One loopback process. Trusted operator-owned directories only. Private
 * state is opened lazily after authentication, and scoped to one request. */
export async function startPilotServer(root: string, manifest: string, port = 4177) {
  let current = await routes(root, manifest, false);
  let reloading = false;
  async function reload() {
    if (reloading) throw new RiscontroError('CONFLICT', 'A route reload is already running.');
    reloading = true;
    try {
      const next = await routes(root, manifest, false);
      // Preserve active requests for unchanged owners during an unrelated
      // rotation. Never transfer an existing key to another installation.
      const previous = new Map([...current.values()].map((route) => [route.token, route]));
      for (const [host, route] of next) {
        const old = previous.get(route.token);
        if (!old) continue;
        if (old.dir !== route.dir || old.origin !== route.origin)
          throw new RiscontroError(
            'CONFLICT',
            'A changed origin or installation requires a fresh dashboard key.',
          );
        next.set(host, old);
      }
      current = next;
      return next.size;
    } finally {
      reloading = false;
    }
  }
  const active = new Map<string, number>();
  let total = 0;
  async function respond(route: Route, host: string, request: Request) {
    // Replacing or removing a key disables even a previously signed cookie
    // immediately on subsequent requests, including during a failed reload.
    const key = await dashboardKey(route.dir).catch(() => undefined);
    if (!key || key !== route.token || current.get(host) !== route) return unavailable();
    let data: ApiData | undefined;
    let reserved = false,
      busy = false;
    try {
      const response = await handle(request, {
        apiToken: key,
        secrets: {},
        asset,
        bindings: { externalCollector: true },
        loadData: async () => {
          if (data) return data;
          const count = active.get(route.dir) ?? 0;
          if (total >= 16 || count >= 4 || current.get(host) !== route) {
            busy = true;
            throw new RiscontroError('UNAVAILABLE', 'Read capacity unavailable.');
          }
          total++;
          active.set(route.dir, count + 1);
          reserved = true;
          data = await openInstallation(route.dir);
          return data;
        },
      });
      return busy || current.get(host) !== route ? unavailable() : response;
    } finally {
      if (reserved) {
        total--;
        const remaining = active.get(route.dir)! - 1;
        if (remaining) active.set(route.dir, remaining);
        else active.delete(route.dir);
      }
      data?.store.driver.close?.();
    }
  }
  const server = await listenForReports('127.0.0.1', port, (authority) => {
    const host = authority.toLowerCase();
    const route = current.get(host);
    if (!route) return;
    return { base: route.origin, respond: (request) => respond(route, host, request) };
  });
  return { server, reload, installations: current.size };
}
