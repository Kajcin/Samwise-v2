import { createReadStream } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';

/** Where uploaded photo files live. Paths look like `<user id>/<plant id>/<file>`. */
export interface PhotoStorage {
  save(storagePath: string, bytes: Buffer): Promise<void>;
  /** The file's contents, or null if it isn't there. */
  open(storagePath: string): Promise<Readable | null>;
  /** Deletes files; missing ones are ignored. */
  remove(storagePaths: string[]): Promise<void>;
}

const SEGMENT = /^[0-9a-zA-Z-]+(\.[a-z]{3,4})?$/;

/** Photo files in a folder on disk (a Docker volume in production). */
export function diskPhotoStorage(root: string): PhotoStorage {
  const base = path.resolve(root);

  // Storage paths come from the database, but check them anyway: plain names only, and
  // never outside the folder.
  function resolve(storagePath: string): string {
    const parts = storagePath.split('/');
    if (parts.length !== 3 || !parts.every((p) => SEGMENT.test(p))) {
      throw new Error(`invalid photo path: ${storagePath}`);
    }
    const full = path.resolve(base, ...parts);
    if (!full.startsWith(base + path.sep)) throw new Error(`invalid photo path: ${storagePath}`);
    return full;
  }

  return {
    async save(storagePath, bytes) {
      const full = resolve(storagePath);
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, bytes, { flag: 'wx' }); // never overwrite
    },
    async open(storagePath) {
      const full = resolve(storagePath);
      try {
        if (!(await stat(full)).isFile()) return null;
      } catch {
        return null;
      }
      return createReadStream(full);
    },
    async remove(storagePaths) {
      await Promise.all(storagePaths.map((p) => rm(resolve(p), { force: true })));
    },
  };
}

/** The image type from the file's first bytes; null if it's none we accept. */
export function sniffImageType(bytes: Buffer): 'jpg' | 'png' | 'webp' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpg';
  }
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    return 'png';
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

export const CONTENT_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};
