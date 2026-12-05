/* @unit-ready */
import * as vscode from 'vscode';
import { createTestNote, createTestWorkspace } from '../../../test/test-utils';
import { NavigationProvider } from './navigation-provider';
import { toVsCodeUri } from '../../utils/vsc-utils';
import {
  createMarkdownParser,
  FoamGraph,
  FoamTags,
  ResourceLink,
} from '@foam/core';

const parser = createMarkdownParser([]);

const DOCUMENT_TEXT = 'See [[meeting]] and [[guide]] here.';

function buildFixture() {
  const workspace = createTestWorkspace();
  const alpha = createTestNote({ uri: '/projects/alpha/meeting.md' });
  const beta = createTestNote({ uri: '/projects/beta/meeting.md' });
  const guide = createTestNote({ uri: '/docs/guide.md' });
  const index = createTestNote({ uri: '/index.md' });
  workspace.set(alpha).set(beta).set(guide).set(index);
  const graph = FoamGraph.fromWorkspace(workspace);
  const tags = FoamTags.fromWorkspace(workspace);
  const provider = new NavigationProvider(
    workspace,
    graph,
    parser,
    tags,
    () => true
  );
  const parsed = parser.parse(index.uri, DOCUMENT_TEXT);
  const document = {
    uri: toVsCodeUri(index.uri),
    getText: () => DOCUMENT_TEXT,
  } as unknown as vscode.TextDocument;

  const positionOn = (rawText: string) => {
    const link = parsed.links.find(l => l.rawText === rawText) as ResourceLink;
    return new vscode.Position(
      link.range.start.line,
      link.range.start.character + 3
    );
  };

  return {
    workspace,
    graph,
    tags,
    provider,
    document,
    positionOn,
    alpha,
    beta,
    guide,
  };
}

describe('Ambiguous same-name wikilink navigation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('offers every same-name candidate and opens the one the user picks', async () => {
    const fixture = buildFixture();
    const pickSpy = vi
      .spyOn(vscode.window, 'showQuickPick')
      .mockImplementation(async (items: any[]) =>
        items.find(item => item.uri.path === fixture.beta.uri.path)
      );

    const definitions = await fixture.provider.provideDefinition(
      fixture.document,
      fixture.positionOn('[[meeting]]')
    );

    expect(pickSpy).toHaveBeenCalledTimes(1);
    const offered = pickSpy.mock.calls[0][0] as Array<{
      label: string;
      description: string;
      uri: { path: string };
    }>;
    expect(offered.map(i => i.uri.path)).toEqual([
      fixture.alpha.uri.path,
      fixture.beta.uri.path,
    ]);
    expect(offered[0].description).toContain('alpha');
    expect(offered[1].description).toContain('beta');
    const options = pickSpy.mock.calls[0][1] as vscode.QuickPickOptions;
    expect(options.matchOnDescription).toBe(true);

    expect(definitions).toHaveLength(1);
    expect(definitions![0].targetUri.path).toEqual(fixture.beta.uri.path);

    fixture.graph.dispose();
    fixture.workspace.dispose();
  });

  it('navigates nowhere when the candidate picker is dismissed', async () => {
    const fixture = buildFixture();
    vi.spyOn(vscode.window, 'showQuickPick').mockResolvedValue(undefined);

    const definitions = await fixture.provider.provideDefinition(
      fixture.document,
      fixture.positionOn('[[meeting]]')
    );

    expect(definitions).toBeUndefined();

    fixture.graph.dispose();
    fixture.workspace.dispose();
  });

  it('opens a unique link directly without showing a picker', async () => {
    const fixture = buildFixture();
    const pickSpy = vi.spyOn(vscode.window, 'showQuickPick');

    const definitions = await fixture.provider.provideDefinition(
      fixture.document,
      fixture.positionOn('[[guide]]')
    );

    expect(pickSpy).not.toHaveBeenCalled();
    expect(definitions).toHaveLength(1);
    expect(definitions![0].targetUri.path).toEqual(fixture.guide.uri.path);

    fixture.graph.dispose();
    fixture.workspace.dispose();
  });
});
