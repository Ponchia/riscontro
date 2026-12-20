import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, mkdir, open, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { RiscontroError } from './errors.js';
import { markdownReview, type OwnerReview } from './review.js';

async function matches(path: string, expected: Buffer) {
  const info = await lstat(path);
  if (!info.isFile() || info.size !== expected.length) return false;
  const file = await open(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const current = await file.stat();
    if (
      !current.isFile() ||
      current.size !== expected.length ||
      (process.platform !== 'win32' && (current.mode & 0o077) !== 0)
    )
      return false;
    const bytes = Buffer.alloc(expected.length);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) return false;
      offset += bytesRead;
    }
    return bytes.equals(expected);
  } finally {
    await file.close();
  }
}

/** Publish a complete file once, including when two scheduler invocations overlap. */
export async function archiveDigest(
  directory: string,
  cadence: 'weekly' | 'monthly',
  review: OwnerReview,
  compact = false,
) {
  const { from, to } = review.window;
  const filename = `riscontro-${review.demo ? 'demo-' : ''}${cadence}-${from}-${to}${compact ? '-compact' : ''}.md`;
  return publishReport(directory, filename, markdownReview(review, compact));
}

export async function publishReport(directory: string, filename: string, text: string) {
  if (!/^riscontro-[a-zA-Z0-9_-]+\.md$/.test(filename))
    throw new RiscontroError('CONFIG', 'Invalid report name.');
  const path = join(directory, filename);
  const staging = join(directory, '.digest-' + randomUUID() + '.tmp');
  const content = Buffer.from(text);
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const file = await open(staging, 'wx', 0o600);
    try {
      try {
        await file.writeFile(content);
        await file.sync();
      } finally {
        await file.close();
      }
      try {
        await link(staging, path);
        return { filename, status: 'Created' } as const;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        if (await matches(path, content)) return { filename, status: 'Unchanged' } as const;
        throw new RiscontroError(
          'CONFLICT',
          'A different or unsafe digest already exists. Inspect it or choose another archive directory.',
        );
      }
    } finally {
      await unlink(staging);
    }
  } catch (error) {
    if (error instanceof RiscontroError) throw error;
    throw new RiscontroError(
      'UNAVAILABLE',
      'Check the private archive directory, free space and hard-link support. Existing reports are preserved.',
    );
  }
}
