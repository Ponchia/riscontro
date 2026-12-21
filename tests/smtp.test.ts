import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect, createServer, type AddressInfo } from 'node:net';
import test from 'node:test';
import { serverMail } from '../src/hosted.js';

const account = {
  host: 'mail.example.org',
  username: 'reports@example.org',
  password: 'synthetic',
};
/** A plain synthetic submission server. Production always connects over TLS. */
async function sink(refuse?: string) {
  const lines: string[] = [];
  const server = createServer((socket) => {
    let data = false;
    let text = '';
    socket.on('error', () => {});
    socket.write('220 ready\r\n');
    socket.on('data', (chunk) => {
      text += chunk;
      for (let at; (at = text.indexOf('\r\n')) >= 0; text = text.slice(at + 2)) {
        const line = text.slice(0, at);
        lines.push(line);
        if (data && line !== '.') continue;
        if (refuse && line.startsWith(refuse)) socket.write('535 private server detail\r\n');
        else if (line.startsWith('EHLO')) socket.write('250-example\r\n250 AUTH PLAIN\r\n');
        else if (line.startsWith('AUTH')) socket.write('235 ok\r\n');
        else if (line === 'DATA') socket.write('354 go\r\n');
        else if (line !== 'QUIT') socket.write('250 ok\r\n');
        data = line === 'DATA';
      }
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return { lines, server, open: () => connect(port, '127.0.0.1') };
}

test('a submission account receives one complete message', async (t) => {
  const { lines, server, open } = await sink();
  t.after(() => server.close());
  await serverMail('reports@example.org', account, open)(
    'owner@example.org',
    'Your Riscontro code',
    'Code 123456 · città',
  );
  assert.equal(
    Buffer.from(lines[1]!.slice(11), 'base64').toString(),
    '\0reports@example.org\0synthetic',
  );
  assert.deepEqual(lines.slice(2, 5), [
    'MAIL FROM:<reports@example.org>',
    'RCPT TO:<owner@example.org>',
    'DATA',
  ]);
  assert.ok(lines.includes('Subject: Your Riscontro code'));
  assert.ok(lines.some((x) => /^Message-ID: <[0-9a-f-]{36}@example\.org>$/.test(x)));
  const start = lines.indexOf('', 5);
  assert.equal(
    Buffer.from(lines.slice(start, lines.indexOf('.')).join(''), 'base64').toString(),
    'Code 123456 · città',
  );
});

test('refusals and dropped connections fail without private detail', async (t) => {
  for (const refuse of ['AUTH', 'RCPT', '.']) {
    const { server, open } = await sink(refuse);
    t.after(() => server.close());
    await assert.rejects(
      serverMail('reports@example.org', account, open)('owner@example.org', 'Code', 'x'),
      { message: 'Mail handoff failed' },
    );
  }
  const closed = createServer((socket) => socket.destroy());
  closed.listen(0, '127.0.0.1');
  await once(closed, 'listening');
  t.after(() => closed.close());
  await assert.rejects(
    serverMail('reports@example.org', account, () =>
      connect((closed.address() as AddressInfo).port, '127.0.0.1'),
    )('owner@example.org', 'Code', 'x'),
    { message: 'Mail handoff failed' },
  );
});
