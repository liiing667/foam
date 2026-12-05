/* @unit-ready */
import * as vscode from 'vscode';
import { createTestNote, createTestWorkspace } from '../../../test/test-utils';
import { getUriInWorkspace } from '../../../test/test-utils-vscode';
import { MapBasedMemento } from '../../utils/vsc-utils';
import { FoamGraph } from '@foam/core';
import { ConnectionsTreeDataProvider } from './connections';
import { NotesProvider } from './notes-explorer';
import {
  AmbiguousLinkTreeItem,
  ResourceTreeItem,
} from '../../utils/tree-views/tree-view-utils';

describe('Ambiguous links in the sidebar', () => {
  const rootUri = getUriInWorkspace('sidebar-root.md');
  const alpha = createTestNote({
    root: rootUri,
    uri: './projects/alpha/meeting.md',
    title: 'Alpha Meeting',
  });
  const beta = createTestNote({
    root: rootUri,
    uri: './projects/beta/meeting.md',
    title: 'Beta Meeting',
  });
  const index = createTestNote({
    root: rootUri,
    uri: './index.md',
    title: 'Index',
    links: [{ slug: 'meeting' }, { slug: 'guide' }],
  });
  const guide = createTestNote({
    root: rootUri,
    uri: './docs/guide.md',
    title: 'Guide',
  });

  const workspace = createTestWorkspace()
    .set(alpha)
    .set(beta)
    .set(index)
    .set(guide);
  const graph = FoamGraph.fromWorkspace(workspace);

  afterAll(() => {
    graph.dispose();
    workspace.dispose();
  });

  it('renders an ambiguity node in Connections with every candidate as a child', async () => {
    const provider = new ConnectionsTreeDataProvider(
      workspace,
      graph,
      new MapBasedMemento(),
      false
    );
    provider.target = index.uri;
    await provider.refresh();

    const topLevel = (await provider.getChildren()) as vscode.TreeItem[];
    const ambiguity = topLevel.find(
      item => item instanceof AmbiguousLinkTreeItem
    ) as AmbiguousLinkTreeItem | undefined;

    expect(ambiguity).toBeDefined();
    expect(ambiguity!.label.toString()).toContain('[[meeting]]');
    expect(ambiguity!.label.toString()).toContain('2 notes share this name');
    expect(ambiguity!.contextValue).toEqual('foam.ambiguous-link');

    const children = await ambiguity!.getChildren();
    const candidateItems = children.filter(
      child => child instanceof ResourceTreeItem
    ) as ResourceTreeItem[];
    expect(candidateItems.map(item => item.resource.uri.path)).toEqual([
      alpha.uri.path,
      beta.uri.path,
    ]);

    // The unique link still renders as an ordinary resource group.
    expect(
      topLevel.some(
        item =>
          item instanceof ResourceTreeItem &&
          item.resource.uri.path === guide.uri.path
      )
    ).toBe(true);

    provider.dispose();
  });

  it('marks every same-name note in the Notes list with the ambiguity indicator', async () => {
    const provider = new NotesProvider(workspace, graph, new MapBasedMemento());
    await provider.viewMode.update('flat');
    await provider.include.update('notes-only');
    provider.refresh();

    const items = (await provider.getChildren()) as ResourceTreeItem[];
    const alphaItem = items.find(
      item => item.resource.uri.path === alpha.uri.path
    )!;
    const betaItem = items.find(
      item => item.resource.uri.path === beta.uri.path
    )!;
    const guideItem = items.find(
      item => item.resource.uri.path === guide.uri.path
    )!;

    expect(alphaItem.iconPath).toBeInstanceOf(vscode.ThemeIcon);
    expect((alphaItem.iconPath as vscode.ThemeIcon).id).toEqual('warning');
    expect(betaItem.iconPath).toBeInstanceOf(vscode.ThemeIcon);
    expect((betaItem.iconPath as vscode.ThemeIcon).id).toEqual('warning');
    expect(alphaItem.description?.toString()).toContain(
      '2 notes share this name'
    );
    // A uniquely named note keeps the file icon and gets no duplicate label.
    expect(guideItem.iconPath).toBe(vscode.ThemeIcon.File);
    expect(guideItem.description?.toString() ?? '').not.toContain(
      'share this name'
    );

    provider.dispose();
  });
});
