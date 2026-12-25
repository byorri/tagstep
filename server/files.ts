import { createHash, randomBytes } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { HttpError } from './errors.ts';

// SVG is excluded on purpose: it can carry scripts.
export const MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
};

const NAME_RE = /^([a-f0-9]{64})\.(png|jpg|jpeg|gif|webp|pdf)$/;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

export function parseFileName(name: string): { hash: string; ext: string } | null {
  const m = NAME_RE.exec(name);
  return m ? { hash: m[1], ext: m[2] } : null;
}

/**
 * Flushes a written file to the disk. Backups and restores call it before they publish a file or commit a database
 * that refers to it: after a power loss the file is then complete, not empty or short.
 */
export function syncFile(path: string): void {
  const fd = openSync(path, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Flushes a folder's entries, so a file renamed into it keeps its name after a power loss. */
export function syncDir(dir: string): void {
  let fd: number;
  try {
    fd = openSync(dir, 'r');
  } catch {
    return; // Windows cannot open a folder like this; NTFS journals the rename itself
  }
  try {
    fsyncSync(fd);
  } catch {
    // not supported by this file system
  } finally {
    closeSync(fd);
  }
}

export function filesDir(home: string): string {
  const d = join(home, 'files');
  mkdirSync(d, { recursive: true });
  return d;
}

/** Stores a content-addressed file. The name must be the SHA-256 of the bytes, so a retried upload is harmless. */
export function storeFile(db: DatabaseSync, home: string, name: string, data: Buffer): { created: boolean } {
  const parsed = parseFileName(name);
  if (!parsed) throw new HttpError(400, 'Ungültiger Dateiname');
  if (data.length === 0 || data.length > MAX_FILE_BYTES)
    throw new HttpError(413, 'Datei leer oder zu groß (max. 25 MB)');
  const hash = createHash('sha256').update(data).digest('hex');
  if (hash !== parsed.hash) throw new HttpError(422, 'Prüfsumme stimmt nicht');
  const target = join(filesDir(home), name);
  let created = false;
  if (!existsSync(target) || statSync(target).size !== data.length) {
    const tmp = target + '.' + randomBytes(6).toString('hex') + '.tmp';
    writeFileSync(tmp, data, { flush: true });
    renameSync(tmp, target);
    created = true;
  }
  db.prepare('INSERT OR IGNORE INTO files (name, size, mime, created_at) VALUES (?, ?, ?, ?)').run(
    name,
    data.length,
    MIME[parsed.ext],
    new Date().toISOString(),
  );
  return { created };
}
