import * as vscode from 'vscode';
import { Logger, URI } from '@foam/core';
import { toVsCodeUri } from '../utils/vsc-utils';

const activeMoves = new Set<string>();

export function destinationFor(source: URI, targetFolder: URI): URI {
  return targetFolder.joinPath(source.getBasename());
}

/**
 * Reserves a source and a target for this window's move transaction. The
 * source and target are captured before any await, so a filter or focus
 * change cannot substitute another folder halfway through the move.
 */
export function lockMove(
  source: URI,
  targetFolder: URI
): () => void {
  const keys = [`source:${source.toString()}`, `target:${targetFolder.toString()}`];
  for (const key of keys) {
    if (activeMoves.has(key)) {
      throw new Error(`A move is already in progress for ${key.slice(7)}`);
    }
  }
  keys.forEach(key => activeMoves.add(key));
  return () => keys.forEach(key => activeMoves.delete(key));
}

async function stat(uri: URI): Promise<vscode.FileStat | undefined> {
  try {
    return await vscode.workspace.fs.stat(toVsCodeUri(uri));
  } catch {
    return undefined;
  }
}

async function isDirectory(uri: URI): Promise<boolean> {
  return (await stat(uri))?.type === vscode.FileType.Directory;
}

async function isFile(uri: URI): Promise<boolean> {
  return (await stat(uri))?.type === vscode.FileType.File;
}

async function rename(from: URI, to: URI): Promise<boolean> {
  const edit = new vscode.WorkspaceEdit();
  edit.renameFile(toVsCodeUri(from), toVsCodeUri(to), { overwrite: false });
  return await vscode.workspace.applyEdit(edit);
}

async function rollback(source: URI, destination: URI) {
  // A failed or cancelled transaction may have moved the file already. Only
  // reverse the move when the file is indeed at the destination and the
  // source is empty; otherwise there is nothing to put back.
  if (!(await isFile(destination)) || (await isFile(source))) {
    return;
  }
  try {
    if (!(await rename(destination, source))) {
      Logger.error(`Could not roll back move of ${source.path}`);
    }
  } catch (error) {
    Logger.error(`Could not roll back move of ${source.path}`, error);
  }
}

export interface MoveOptions {
  token?: vscode.CancellationToken;
  /** Set after the move has been committed, before link syncing returns. */
  verify?: (destination: URI) => Promise<void>;
}

/**
 * Moves one file through VS Code's file-rename pipeline, so Foam's wikilink
 * updates run. Either the file ends up at `targetFolder` or it is put back
 * where it started.
 */
export async function moveResource(
  source: URI,
  targetFolder: URI,
  options: MoveOptions = {}
): Promise<URI> {
  const destination = destinationFor(source, targetFolder);
  if (destination.isEqual(source)) {
    return destination;
  }

  const release = lockMove(source, targetFolder);
  let moved = false;
  try {
    if (options.token?.isCancellationRequested) {
      throw new Error('Move cancelled');
    }
    if (!(await isFile(source))) {
      throw new Error(`Source file not found: ${source.path}`);
    }
    if (!(await isDirectory(targetFolder))) {
      throw new Error(`Target folder not found: ${targetFolder.path}`);
    }
    if (await isFile(destination)) {
      throw new Error(`Destination already exists: ${destination.path}`);
    }

    if (!(await rename(source, destination))) {
      throw new Error('Move was not applied');
    }
    moved = true;

    if (options.token?.isCancellationRequested) {
      throw new Error('Move cancelled');
    }
    await options.verify?.(destination);
    return destination;
  } catch (error) {
    if (moved) {
      await rollback(source, destination);
    }
    throw error;
  } finally {
    release();
  }
}
