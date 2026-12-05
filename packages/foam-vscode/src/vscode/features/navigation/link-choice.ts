import * as vscode from 'vscode';
import { FoamWorkspace, Resource, ResourceLink, URI } from '@foam/core';
import { createLinkCandidateItems } from './link-candidate-items';

/**
 * The identifier a wikilink points at, without brackets, section, block
 * anchor or alias — e.g. `[[projects/meeting#agenda|Meeting]]` →
 * `projects/meeting`. Used in the picker prompt.
 */
export function linkIdentifierText(link: ResourceLink): string {
  const inner = link.rawText.replace(/^\[\[/, '').replace(/\]\]$/, '');
  return inner.split('#')[0].split('|')[0].trim() || link.rawText;
}

/**
 * Resolves a link for an explicit open action.
 *
 * - A unique target returns the resolved URI straight away: unique links
 *   open directly, with no picker.
 * - An ambiguous same-name identifier (several notes share the name) keeps
 *   every candidate and asks the user to choose one. The chosen candidate
 *   keeps the link's section/block fragment. Dismissing the picker resolves
 *   to `undefined` and navigates nowhere.
 */
export async function chooseLinkTarget(
  workspace: FoamWorkspace,
  resource: Resource,
  link: ResourceLink
): Promise<URI | undefined> {
  const resolution = workspace.resolveLinkWithCandidates(resource, link);
  if (resolution.candidates.length <= 1) {
    return resolution.target;
  }

  const items = createLinkCandidateItems(workspace, resolution.candidates);
  const picked = await vscode.window.showQuickPick(items, {
    placeHolder: `Multiple notes match '${linkIdentifierText(
      link
    )}' — choose the note to open`,
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (!picked) {
    return undefined;
  }
  return picked.uri.with({ fragment: resolution.target.fragment ?? '' });
}
