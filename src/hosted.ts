import { spawn } from 'node:child_process';
import { realpath, access, constants } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { listenForReports } from './server.js';
import { privateJson } from './private-input.js';
import { checkPath } from './installation.js';
import { invariant } from './errors.js';
import { submit, type MailServer } from './smtp.js';
import { accounts, Accounts, mailbox, type Mail } from './hosted/accounts.js';
import { HostedJobs } from './hosted/jobs.js';
import { HostedService } from './hosted/service.js';
import { readInvitations } from './hosted/setup.js';
import { readServices } from './hosted/settings.js';
import { replayRemovals } from './hosted/removal.js';

const mailer = '/usr/sbin/sendmail';
function compose(from: string, to: string, subject: string, text: string) {
  invariant(mailbox(to) && /^[a-zA-Z0-9 -]+$/.test(subject), 'Invalid mail headers.');
  return [
    'From: ' + from,
    'To: ' + to,
    'Subject: ' + subject,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(text)
      .toString('base64')
      .match(/.{1,76}/g)!
      .join('\n'),
    '',
  ].join('\n');
}
export function serverMail(
  from: string,
  server: MailServer,
  connect?: Parameters<typeof submit>[4],
): Mail {
  invariant(mailbox(from), 'Configure the sender.');
  return async (to, subject, text) =>
    submit(server, from, to, compose(from, to, subject, text), connect);
}
export function localMail(from: string, executable = mailer): Mail {
  invariant(mailbox(from), 'Configure the sender.');
  return (to, subject, text) =>
    new Promise<void>((resolve, reject) => {
      const body = compose(from, to, subject, text);
      const child = spawn(executable, ['-i', '-t'], {
        timeout: 15000,
        killSignal: 'SIGKILL',
        env: { PATH: '/usr/bin:/bin' },
        stdio: ['pipe', 'ignore', 'ignore'],
      });
      child.on('error', reject);
      child.stdin.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve() : reject(Error('Mail handoff failed'))));
      child.stdin.end(body);
    });
}
export async function startHosted(
  root: string,
  origin: string,
  from: string,
  port = 4180,
  send?: Mail,
  host = '127.0.0.1',
) {
  invariant(host === '127.0.0.1' || host === '0.0.0.0', 'Use 127.0.0.1 or 0.0.0.0.');
  const location = new URL(origin);
  invariant(
    location.origin === origin &&
      location.protocol === 'https:' &&
      Number.isInteger(port) &&
      port >= 0 &&
      port <= 65535,
    'Use an exact HTTPS origin and port.',
  );
  const folder = await realpath(root);
  const file = join(folder, 'invitations.json');
  invariant(!((await checkPath(file)).mode & 0o077), 'Keep invitations private.');
  const invitations = readInvitations(await privateJson(file, 4 * 1024 * 1024));
  const services = await readServices(folder);
  if (!send && !services.mail) await access(mailer, constants.X_OK);
  const deliver = send ?? (services.mail ? serverMail(from, services.mail) : localMail(from));
  const db = await accounts(folder);
  try {
    await replayRemovals(folder, db);
  } catch (error) {
    db.close();
    throw error;
  }
  const users = new Accounts(db, invitations, deliver, services);
  const service = new HostedService(folder, users, origin);
  const jobs = new HostedJobs(folder, users, origin);
  try {
    const server = await listenForReports(host, port, (authority) =>
      authority === location.host
        ? { base: origin, hostedHooks: true, respond: (req) => service.respond(req) }
        : undefined,
    );
    let task: Promise<void> | undefined;
    const tick = () => {
      if (!task)
        task = jobs
          .tick()
          .then(
            () => {},
            () => {
              console.warn('Background pass failed. Check private storage and process ownership.');
            },
          )
          .finally(() => {
            task = undefined;
          });
    };
    tick();
    const timer = setInterval(tick, 60000);
    return {
      server,
      async close() {
        clearInterval(timer);
        await new Promise<void>((resolve) => server.close(() => resolve()));
        await task;
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , root, origin, from, port, host] = process.argv;
  if (!root || !origin || !from)
    throw Error('Usage: node dist/hosted.js ROOT HTTPS_ORIGIN FROM_EMAIL [PORT] [HOST]');
  startHosted(root, origin, from, Number(port ?? 4180), undefined, host).then(
    (app) => {
      let closing = false;
      const stop = () => {
        if (!closing) {
          closing = true;
          void app.close();
        }
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      console.log('Riscontro hosted pilot listening on ' + (host ?? 'loopback') + '.');
    },
    () => {
      console.error(
        'Hosted pilot startup failed. Check private directory, invitations, origin, sender, mail settings and port.',
      );
      process.exitCode = 1;
    },
  );
}
