import { constants } from 'node:fs';
import { RiscontroError } from './errors.js';

export async function privateJson(
  path: string | undefined,
  maximumBytes = 32 * 1024 * 1024,
): Promise<unknown> {
  const text = await privateText(path, maximumBytes);
  try {
    return JSON.parse(text);
  } catch {
    throw new RiscontroError(
      'CONFIG',
      'Cannot parse private JSON input. Contents were not echoed.',
    );
  }
}

export async function privateText(path: string | undefined, maximumBytes: number): Promise<string> {
  try {
    return new TextDecoder('utf8', { fatal: true }).decode(await privateBytes(path, maximumBytes));
  } catch (error) {
    if (error instanceof RiscontroError) throw error;
    throw new RiscontroError('CONFIG', 'Cannot read private input. Contents were not echoed.');
  }
}

export async function privateBytes(
  path: string | undefined,
  maximumBytes: number,
): Promise<Buffer> {
  if (!path) throw new RiscontroError('CONFIG', 'Pass the required input file.');
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1)
    throw new RiscontroError('CONFIG', 'Private input needs a positive byte budget.');
  try {
    // Read at most the declared budget even for unexpectedly large files.
    const { open } = await import('node:fs/promises');
    // A POSIX FIFO must not block before fstat can reject non-regular input.
    // O_NONBLOCK is unavailable on Windows; ordinary files retain read-only mode.
    const file = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
    try {
      const info = await file.stat();
      if (!info.isFile())
        throw new RiscontroError('CONFIG', 'Private input must be a regular file.');
      if (info.size > maximumBytes)
        throw new RiscontroError('ROW_LIMIT', 'Private input exceeds its byte budget.');
      // Allocate for bytes being read, not the entire allowance. The extra byte
      // still detects a file that grows beyond the budget after stat().
      const chunks: Buffer[] = [];
      let size = 0;
      for (;;) {
        const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, maximumBytes + 1 - size));
        const read = await file.read(buffer, 0, buffer.length, null);
        if (!read.bytesRead) break;
        size += read.bytesRead;
        if (size > maximumBytes)
          throw new RiscontroError('ROW_LIMIT', 'Private input exceeds its byte budget.');
        chunks.push(buffer.subarray(0, read.bytesRead));
      }
      return Buffer.concat(chunks, size);
    } finally {
      await file.close();
    }
  } catch (error) {
    if (error instanceof RiscontroError) throw error;
    throw new RiscontroError('CONFIG', 'Cannot read private input. Contents were not echoed.');
  }
}
