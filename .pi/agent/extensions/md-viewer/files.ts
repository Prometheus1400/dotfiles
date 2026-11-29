import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

export async function readBoundedFile(path: string, maxBytes: number, tooLarge: string) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error('Not a regular file');
    if (info.size > maxBytes) throw new Error(tooLarge);
    const bytes = Buffer.allocUnsafe(Math.min(maxBytes, info.size) + 1);
    let size = 0;
    while (size < bytes.length) {
      const { bytesRead } = await handle.read(bytes, size, bytes.length - size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > info.size) throw new Error('File changed while reading');
    return bytes.subarray(0, size);
  } finally {
    await handle.close();
  }
}
