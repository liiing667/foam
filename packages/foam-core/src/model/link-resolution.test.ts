import { describe, expect, it } from 'vitest';
import { FoamGraph } from './graph';
import { createTestNote, createTestWorkspace } from '../../test/test-utils';

/**
 * Two notes can share a basename in different folders. Short-form
 * identifiers (`[[meeting]]`) then have several real targets. Resolution must
 * keep the whole candidate set instead of collapsing to the path-sorted
 * first one, while the deterministic primary URI stays available for the
 * graph and for callers that still need one target.
 */
describe('Ambiguous link candidate resolution', () => {
  const AMBIGUOUS_PATHS = [
    '/projects/alpha/meeting.md',
    '/projects/beta/meeting.md',
  ];

  const setup = () => {
    const workspace = createTestWorkspace();
    workspace
      .set(createTestNote({ uri: AMBIGUOUS_PATHS[0] }))
      .set(createTestNote({ uri: AMBIGUOUS_PATHS[1] }))
      .set(createTestNote({ uri: '/docs/guide.md' }));
    const index = createTestNote({
      uri: '/index.md',
      links: [
        { slug: 'meeting' },
        { slug: 'guide' },
        { slug: 'meeting#agenda' },
        { to: '../projects/beta/meeting.md' },
      ],
    });
    workspace.set(index);
    return { workspace, index };
  };

  it('returns every same-name candidate in path order for an ambiguous wikilink', () => {
    const { workspace, index } = setup();

    const candidates = workspace.listLinkCandidates(index.links[0]);

    expect(candidates.map(resource => resource.uri.path)).toEqual(
      AMBIGUOUS_PATHS
    );
  });

  it('returns no candidates when the identifier is unique', () => {
    const { workspace, index } = setup();

    expect(workspace.listLinkCandidates(index.links[1])).toEqual([]);
  });

  it('matches the fragment link against the bare identifier and keeps the fragment on the primary target', () => {
    const { workspace, index } = setup();
    const fragmentLink = index.links[2];

    const resolution = workspace.resolveLinkWithCandidates(index, fragmentLink);

    expect(resolution.candidates.map(resource => resource.uri.path)).toEqual(
      AMBIGUOUS_PATHS
    );
    expect(resolution.target.path).toEqual(AMBIGUOUS_PATHS[0]);
    expect(resolution.target.fragment).toEqual('agenda');
  });

  it('returns no candidates for direct path links', () => {
    const { workspace, index } = setup();

    expect(workspace.listLinkCandidates(index.links[3])).toEqual([]);
  });

  it('keeps the deterministic primary as resolveLink and find do', () => {
    const { workspace, index } = setup();
    const link = index.links[0];

    expect(workspace.resolveLink(index, link).path).toEqual(AMBIGUOUS_PATHS[0]);
    expect(workspace.find('meeting')?.uri.path).toEqual(AMBIGUOUS_PATHS[0]);
  });

  it('attaches the candidate set to the graph connection while keeping the primary target', () => {
    const { workspace, index } = setup();
    const graph = FoamGraph.fromWorkspace(workspace);

    const connection = graph
      .getLinks(index.uri)
      .find(c => c.link.rawText === '[[meeting]]')!;

    expect(connection.target.path).toEqual(AMBIGUOUS_PATHS[0]);
    expect(connection.candidates?.map(uri => uri.path)).toEqual(
      AMBIGUOUS_PATHS
    );

    graph.dispose();
    workspace.dispose();
  });

  it('preserves candidates across a full graph rebuild and a fresh graph', () => {
    const { workspace, index } = setup();
    const graph = FoamGraph.fromWorkspace(workspace, true);

    const ambiguousConnection = () =>
      graph.getLinks(index.uri).find(c => c.link.rawText === '[[meeting]]')!;

    graph.update();
    expect(ambiguousConnection().candidates?.map(u => u.path)).toEqual(
      AMBIGUOUS_PATHS
    );

    graph.update();
    expect(ambiguousConnection().candidates?.map(u => u.path)).toEqual(
      AMBIGUOUS_PATHS
    );

    const rebuilt = FoamGraph.fromWorkspace(workspace);
    const fresh = rebuilt
      .getLinks(index.uri)
      .find(c => c.link.rawText === '[[meeting]]')!;
    expect(fresh.candidates?.map(u => u.path)).toEqual(AMBIGUOUS_PATHS);

    rebuilt.dispose();
    graph.dispose();
    workspace.dispose();
  });

  it('adds a new same-name note to the candidate set after it is created', () => {
    const { workspace, index } = setup();
    const graph = FoamGraph.fromWorkspace(workspace, true);

    workspace.set(createTestNote({ uri: '/aaa/meeting.md' }));

    const connection = graph
      .getLinks(index.uri)
      .find(c => c.link.rawText === '[[meeting]]')!;
    expect(connection.candidates?.map(u => u.path)).toEqual([
      '/aaa/meeting.md',
      ...AMBIGUOUS_PATHS,
    ]);

    graph.dispose();
    workspace.dispose();
  });
});
