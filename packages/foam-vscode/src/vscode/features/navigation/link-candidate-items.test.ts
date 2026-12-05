import { describe, expect, it } from 'vitest';
import { createTestNote, createTestWorkspace } from '../../../test/test-utils';
import { createLinkCandidateItems } from './link-candidate-items';

describe('createLinkCandidateItems', () => {
  it('labels each same-name candidate with its title and workspace-relative path', () => {
    const workspace = createTestWorkspace();
    const alpha = createTestNote({
      uri: '/projects/alpha/meeting.md',
      title: 'Alpha Meeting',
    });
    const beta = createTestNote({
      uri: '/projects/beta/meeting.md',
      title: 'Beta Meeting',
      aliases: ['Sync'],
    });
    workspace.set(alpha).set(beta);

    const items = createLinkCandidateItems(workspace, [alpha, beta]);

    expect(items.map(i => i.label)).toEqual(['Alpha Meeting', 'Beta Meeting']);
    expect(items.map(i => i.description)).toEqual([
      'projects/alpha/meeting.md',
      'projects/beta/meeting.md',
    ]);
    expect(items[0].detail).toBeUndefined();
    expect(items[1].detail).toBe('Alias: Sync');
    expect(items.map(i => i.uri.path)).toEqual([
      '/projects/alpha/meeting.md',
      '/projects/beta/meeting.md',
    ]);
  });

  it('falls back to the file basename when the note has no title', () => {
    const workspace = createTestWorkspace();
    const note = createTestNote({ uri: '/projects/alpha/meeting.md' });

    const [item] = createLinkCandidateItems(workspace, [note]);

    expect(item.label).toEqual('meeting.md');
  });
});
