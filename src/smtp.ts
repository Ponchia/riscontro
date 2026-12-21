import { randomUUID } from 'node:crypto';
import { connect as secure } from 'node:tls';
import type { Duplex } from 'node:stream';

export interface MailServer {
  host: string;
  port?: number;
  username: string;
  password: string;
}
const failed = () => Error('Mail handoff failed');

/** Implicit TLS with normal certificate and hostname checks. No STARTTLS
 * fallback, so the password can never travel over a plain connection. */
const open = (server: MailServer): Duplex =>
  secure({ host: server.host, port: server.port ?? 465, servername: server.host });

/** Hand one message to an authenticated submission server. Resolves only once
 * the server has accepted it. Errors carry no server text or credentials. */
export async function submit(
  server: MailServer,
  from: string,
  to: string,
  message: string,
  connect = open,
) {
  const socket = connect(server);
  const replies: number[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  let text = '';
  const end = () => {
    ended = true;
    wake?.();
  };
  const timer = setTimeout(() => socket.destroy(failed()), 15000);
  socket.setEncoding('utf8');
  socket.on('data', (chunk: string) => {
    text += chunk;
    if (text.length > 16384) return void socket.destroy(failed());
    for (let at; (at = text.indexOf('\n')) >= 0; text = text.slice(at + 1)) {
      // "250-" continues a reply and "250 " completes it.
      const code = /^(\d{3})(?: |\r|\n)/.exec(text.slice(0, at + 1))?.[1];
      if (code) replies.push(Number(code));
    }
    wake?.();
  });
  socket.on('error', end);
  socket.on('close', end);
  const expect = async (wanted: number) => {
    while (!replies.length && !ended) await new Promise<void>((resolve) => (wake = resolve));
    if (replies.shift() !== wanted) throw failed();
  };
  const say = async (line: string, wanted: number) => {
    socket.write(line + '\r\n');
    await expect(wanted);
  };
  try {
    await expect(220);
    await say('EHLO riscontro', 250);
    const login = Buffer.from(`\0${server.username}\0${server.password}`).toString('base64');
    await say('AUTH PLAIN ' + login, 235);
    await say(`MAIL FROM:<${from}>`, 250);
    await say(`RCPT TO:<${to}>`, 250);
    await say('DATA', 354);
    const headers = [
      'Date: ' + new Date().toUTCString().replace('GMT', '+0000'),
      `Message-ID: <${randomUUID()}@${from.split('@')[1]}>`,
    ];
    const body = [...headers, ...message.split('\n')].map((x) => (x.startsWith('.') ? '.' + x : x));
    await say(body.join('\r\n') + '\r\n.', 250);
    socket.write('QUIT\r\n'); // Already accepted. A lost goodbye is not a failure.
  } finally {
    clearTimeout(timer);
    socket.end();
    setTimeout(() => socket.destroy(), 1000).unref();
  }
}
