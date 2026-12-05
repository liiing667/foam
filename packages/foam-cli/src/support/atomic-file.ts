import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Writes `content` to a same-directory temporary file, fsyncs it, and renames
 * it over `filePath`. The destination therefore only ever appears as a
 * complete file; a crash leaves at most a uniquely named temp file, which the
 * caller can ignore or clean up.
 */
export async function writeFileAtomic(
  filePath: string,
  content: string
): Promise<void> {
  const directory = path.dirname(filePath);
  await fs.mkdir(directory, { recursive: true });

  const temporaryPath = path.join(
    directory,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomUUID()}.tmp`
  );

  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(temporaryPath, 'wx');
    await handle.writeFile(content, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;

    await fs.rename(temporaryPath, filePath);
    await fsyncDirectory(directory);
  } catch (error) {
    if (handle) {
      await handle.close().catch(() => undefined);
    }
    await fs.unlink(temporaryPath).catch(() => undefined);
    throw error;
  }
}

async function fsyncDirectory(directory: string): Promise<void> {
  let handle: fs.FileHandle | undefined;
  try {
    handle = await fs.open(directory, 'r');
    await handle.sync();
  } catch {
    // Directory fsync is durability hardening, not required for the atomic
    // rename visibility guarantee on every platform.
  } finally {
    await handle?.close().catch(() => undefined);
  }
}
