import * as vscode from 'vscode';
import { Foam, GlobMatcher, URI } from '@foam/core';
import { toVsCodeUri } from '../utils/vsc-utils';

interface FolderCache {
  folders?: URI[];
  pending?: Promise<URI[]>;
}

const caches = new WeakMap<Foam, FolderCache>();

/**
 * All directories under the workspace roots, including directories that hold
 * no indexed file. Cached per Foam instance until a folder event invalidates
 * it, because the graph is rebuilt on every note change.
 */
export function listWorkspaceFolders(foam: Foam): Promise<URI[]> {
  const cache = caches.get(foam) ?? {};
  caches.set(foam, cache);
  if (cache.folders) {
    return Promise.resolve(cache.folders);
  }
  if (!cache.pending) {
    const pending = scanWorkspaceFolders(foam)
      .then(folders => {
        cache.folders = folders;
        return folders;
      })
      .finally(() => {
        cache.pending = undefined;
      });
    cache.pending = pending;
    return pending;
  }
  return cache.pending;
}

export function invalidateWorkspaceFolders(foam: Foam): void {
  const cache = caches.get(foam);
  if (cache) {
    cache.folders = undefined;
    cache.pending = undefined;
  }
}

async function scanWorkspaceFolders(foam: Foam): Promise<URI[]> {
  const folders: URI[] = [];
  const seen = new Set<string>();
  // Include globs select files, not directories: a workspace indexing
  // `notes/**` still has to descend through `notes/` to find its empty
  // folders. Excludes are the part that should stop the walk.
  const excludes = foam.services?.matcher?.exclude ?? [];
  const matcher = new GlobMatcher(
    foam.workspace.roots.map(uri => ({
      uri,
      include: ['**/*'],
      exclude: excludes,
    }))
  );

  const walk = async (folder: URI) => {
    let entries: [string, vscode.FileType][];
    try {
      entries = await vscode.workspace.fs.readDirectory(toVsCodeUri(folder));
    } catch {
      return;
    }
    for (const [name, type] of entries) {
      if (type !== vscode.FileType.Directory) {
        continue;
      }
      if (['.git', '.hg', '.svn', '.foam', 'node_modules'].includes(name)) {
        continue;
      }
      const child = folder.joinPath(name);
      if (matcher && !matcher.isMatch(child)) {
        continue;
      }
      if (!seen.has(child.toString())) {
        seen.add(child.toString());
        folders.push(child);
      }
      await walk(child);
    }
  };

  for (const root of foam.workspace.roots) {
    await walk(root);
  }
  return folders;
}
