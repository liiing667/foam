import { FoamGraph } from '../model/graph';
import { Resource } from '../model/note';
import { URI } from '../model/uri';
import { FoamWorkspace } from '../model/workspace';
import { FoamError } from '../common/errors';
import { MarkdownLink } from './markdown-link';
import { WorkspaceTextEdit } from './text-edit';

/**
 * A link that could not be parsed while planning a rename. The source file
 * holding it contributes no edits, so it is never left half updated.
 */
export interface LinkIntegrityBlocker {
  /** The file that contains the link. */
  source: URI;
  /** The link exactly as written. */
  rawText: string;
  /** Why it could not be handled. */
  message: string;
}

/**
 * The result of planning link updates for a rename: edits for the source
 * files whose links can all be parsed, plus every link that prevented a file
 * from being updated.
 */
export interface LinkIntegrityPlan {
  edits: WorkspaceTextEdit[];
  blockers: LinkIntegrityBlocker[];
}

/**
 * Builds a future-state workspace reflecting the given renames.
 * Old URIs are removed and new URIs are added, so that getIdentifier correctly
 * disambiguates renamed files against each other and against the rest of the workspace.
 */
function buildFutureWorkspace(
  workspace: FoamWorkspace,
  renames: Array<{ oldResource: Resource; newUri: URI }>
): FoamWorkspace {
  const future = new FoamWorkspace(workspace.roots, workspace.defaultExtension);
  for (const resource of workspace.list()) {
    future.set(resource);
  }
  for (const { oldResource, newUri } of renames) {
    future.delete(oldResource.uri);
    future.set({ ...oldResource, uri: newUri });
  }
  return future;
}

/**
 * `getDirectoryIdentifier` normalizes paths to lowercase for case-insensitive
 * matching, so its return value is always lowercase. This helper restores
 * the correct casing by matching the identifier's segments against the actual
 * path segments of the directory URI.
 *
 * Example: lowerId='folderb', dirPath='/folderB' → 'folderB'
 * Example: lowerId='parent/folderb', dirPath='/parent/folderB' → 'parent/folderB'
 */
function toCorrectCase(lowerId: string, dirUri: URI): string {
  const idSegments = lowerId.split('/');
  const pathSegments = dirUri.path.split('/').filter(Boolean);
  return pathSegments.slice(-idSegments.length).join('/');
}

/**
 * Core computation: given a list of (oldResource → newUri) pairs, computes
 * all wikilink edits needed in files that link to those resources.
 *
 * Uses a future-state workspace for identifier computation, so that:
 * - Files being renamed don't compete with their own old paths.
 * - Files within the same batch (e.g. a directory rename) correctly disambiguate
 *   against each other in the post-rename state.
 * - Directory-style identifiers (e.g. [[folderA]] → [[folderB]]) are preserved.
 */
function computeRenamePlanForPairs(
  workspace: FoamWorkspace,
  graph: FoamGraph,
  renames: Array<{ oldResource: Resource; newUri: URI }>
): LinkIntegrityPlan {
  if (renames.length === 0) {
    return { edits: [], blockers: [] };
  }

  const futureWorkspace = buildFutureWorkspace(workspace, renames);
  const allEdits: WorkspaceTextEdit[] = [];
  const blockers: LinkIntegrityBlocker[] = [];
  const blockedSources = new Set<string>();

  for (const { oldResource, newUri } of renames) {
    const connections = graph.getBacklinks(oldResource.uri);
    // getDirectoryIdentifier normalizes to lowercase; comparison must be case-insensitive
    const oldDirIdentifier = workspace.getDirectoryIdentifier(oldResource.uri);

    for (const connection of connections) {
      if (connection.link.type !== 'wikilink') {
        continue;
      }
      try {
        const { target: linkTarget } = MarkdownLink.analyzeLink(
          connection.link
        );
        let identifier: string;
        if (
          oldDirIdentifier &&
          linkTarget.toLocaleLowerCase() === oldDirIdentifier
        ) {
          // Link uses a directory-style identifier (e.g. [[folderA]]). Compute the
          // new directory identifier and restore its correct casing from the URI.
          const newDirUri = newUri.getDirectory();
          const lowerId = futureWorkspace.getDirectoryIdentifier(newUri);
          identifier = lowerId
            ? toCorrectCase(lowerId, newDirUri)
            : futureWorkspace.getIdentifier(newUri);
        } else {
          identifier = futureWorkspace.getIdentifier(newUri);
        }

        const edit = MarkdownLink.createUpdateLinkEdit(connection.link, {
          target: identifier,
        });
        allEdits.push({ uri: connection.source, edit });
      } catch (e) {
        // A partial plan would rewrite the readable links and leave this one
        // pointing at the old path, so no edit is emitted for its source file.
        blockedSources.add(connection.source.toString());
        blockers.push({
          source: connection.source,
          rawText: connection.link.rawText,
          message: e instanceof Error ? e.message : String(e),
        });
      }
    }
  }

  return {
    edits: allEdits.filter(e => !blockedSources.has(e.uri.toString())),
    blockers,
  };
}

function throwIfBlocked(plan: LinkIntegrityPlan): WorkspaceTextEdit[] {
  if (plan.blockers.length === 0) {
    return plan.edits;
  }

  const details = plan.blockers
    .map(b => `${b.source.toString()} (${b.rawText}): ${b.message}`)
    .join('\n');
  throw new FoamError(
    'invalid_input',
    `Cannot update links: ${plan.blockers.length} link(s) could not be parsed. No links were changed.\n${details}`,
    {
      blockers: plan.blockers.map(b => ({
        source: b.source.toString(),
        rawText: b.rawText,
        message: b.message,
      })),
    }
  );
}

/**
 * Plans the wikilink edits for a note rename without applying them.
 * `blockers` names every link that could not be parsed. A source file holding
 * one contributes no edits, so it is never left half updated.
 */
export function planWikilinkRenameEdits(
  workspace: FoamWorkspace,
  graph: FoamGraph,
  oldUri: URI,
  newUri: URI
): LinkIntegrityPlan {
  const oldResource = workspace.find(oldUri);
  if (!oldResource) {
    return { edits: [], blockers: [] };
  }
  return computeRenamePlanForPairs(workspace, graph, [
    { oldResource, newUri },
  ]);
}

export function computeWikilinkRenameEdits(
  workspace: FoamWorkspace,
  graph: FoamGraph,
  oldUri: URI,
  newUri: URI
): WorkspaceTextEdit[] {
  return throwIfBlocked(
    planWikilinkRenameEdits(workspace, graph, oldUri, newUri)
  );
}

/**
 * Lists every resource indexed under `oldDirUri`, paired with the URI it will
 * live at once the directory has been moved to `newDirUri`.
 *
 * Used both to rewrite the links pointing into the directory and to migrate the
 * workspace entries themselves, so the two always agree on what is moving.
 */
export function listDirectoryRenamePairs(
  workspace: FoamWorkspace,
  oldDirUri: URI,
  newDirUri: URI
): Array<{ oldResource: Resource; newUri: URI }> {
  // The trailing slash keeps a sibling that merely shares a name prefix
  // (`notes-archive` next to `notes`) out of the list.
  const oldDirPrefix = oldDirUri.path + '/';
  return workspace
    .list()
    .filter(r => r.uri.path.startsWith(oldDirPrefix))
    .map(r => ({
      oldResource: r,
      newUri: newDirUri.joinPath(r.uri.path.slice(oldDirPrefix.length)),
    }));
}

export function planDirectoryWikilinkRenameEdits(
  workspace: FoamWorkspace,
  graph: FoamGraph,
  oldDirUri: URI,
  newDirUri: URI
): LinkIntegrityPlan {
  return computeRenamePlanForPairs(
    workspace,
    graph,
    listDirectoryRenamePairs(workspace, oldDirUri, newDirUri)
  );
}

export function computeDirectoryWikilinkRenameEdits(
  workspace: FoamWorkspace,
  graph: FoamGraph,
  oldDirUri: URI,
  newDirUri: URI
): WorkspaceTextEdit[] {
  return throwIfBlocked(
    planDirectoryWikilinkRenameEdits(workspace, graph, oldDirUri, newDirUri)
  );
}
