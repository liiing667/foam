import { FoamWorkspace, Resource, URI, uriToWorkspacePath } from '@foam/core';

export interface LinkCandidateItem {
  /** The note title, or its file name when it has no title. */
  label: string;
  /** Workspace-relative path — what tells same-named notes apart. */
  description: string;
  /** Aliases the note is known by, when any. */
  detail?: string;
  /** The candidate resource. */
  resource: Resource;
  /** The candidate resource URI (without a link fragment). */
  uri: URI;
}

/**
 * Builds QuickPick items for the notes a same-name wikilink can resolve to.
 * Candidates are already path-sorted by the workspace; the label is the note
 * title and the description its workspace-relative path, so two notes named
 * `meeting` in different folders are distinguishable.
 */
export function createLinkCandidateItems(
  workspace: FoamWorkspace,
  candidates: Resource[]
): LinkCandidateItem[] {
  return candidates.map(resource => ({
    label: resource.title || resource.uri.getBasename(),
    description: uriToWorkspacePath(resource.uri, workspace),
    detail:
      resource.aliases.length > 0
        ? `Alias: ${resource.aliases.map(alias => alias.title).join(', ')}`
        : undefined,
    resource,
    uri: resource.uri,
  }));
}
