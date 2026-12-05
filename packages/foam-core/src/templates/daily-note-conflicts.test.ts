import { URI } from '../model/uri';
import { createTestNote, createTestWorkspace } from '../../test/test-utils';
import { partsFromTemplateFilepath } from './daily-note-path-pattern';
import {
  dailyNoteConflictFor,
  dailyNoteConflicts,
} from './daily-note-conflicts';
import { findPreviousDailyNote } from './previous-daily-note';

// A relative filepath anchors at the end of the path, so a workspace
// migrated from elsewhere can hold two notes claiming the same day.
const pattern = partsFromTemplateFilepath(
  'journal/${FOAM_DATE_YEAR}-${FOAM_DATE_MONTH}-${FOAM_DATE_DATE}.md'
);

const workspaceWith = (paths: string[]) => {
  const workspace = createTestWorkspace([URI.file('/workspace')]);
  paths.forEach(uri => workspace.set(createTestNote({ uri })));
  return workspace;
};

describe('dailyNoteConflicts', () => {
  it('groups the notes claiming the same date, oldest date first', () => {
    const workspace = workspaceWith([
      '/workspace/journal/2026-09-14.md',
      '/workspace/old/journal/2026-09-14.md',
      '/workspace/journal/2026-09-11.md',
      '/workspace/migrated/journal/2026-09-11.md',
    ]);

    const conflicts = dailyNoteConflicts(workspace, pattern);

    expect(conflicts.map(conflict => conflict.date)).toEqual([
      new Date(2026, 8, 11),
      new Date(2026, 8, 14),
    ]);
  });

  it('lists the candidates of a date sorted by path, so the order is stable', () => {
    const workspace = workspaceWith([
      '/workspace/old/journal/2026-09-14.md',
      '/workspace/journal/2026-09-14.md',
    ]);

    const [conflict] = dailyNoteConflicts(workspace, pattern);

    expect(conflict.candidates.map(c => c.uri.path)).toEqual([
      '/workspace/journal/2026-09-14.md',
      '/workspace/old/journal/2026-09-14.md',
    ]);
  });

  it('reports no conflict for dates a single note claims — the common case', () => {
    const workspace = workspaceWith([
      '/workspace/journal/2026-09-14.md',
      '/workspace/journal/2026-09-15.md',
    ]);

    expect(dailyNoteConflicts(workspace, pattern)).toEqual([]);
    expect(
      dailyNoteConflictFor(workspace, pattern, new Date(2026, 8, 14))
    ).toBeUndefined();
  });

  it('ignores notes that do not match the daily note path', () => {
    const workspace = workspaceWith([
      '/workspace/journal/2026-09-14.md',
      '/workspace/journal/2026-09-14-standup.md',
      '/workspace/notes/2026-09-14.md',
    ]);

    expect(dailyNoteConflicts(workspace, pattern)).toEqual([]);
  });

  it('finds the conflict for a date carrying a wall-clock time', () => {
    const workspace = workspaceWith([
      '/workspace/journal/2026-09-14.md',
      '/workspace/old/journal/2026-09-14.md',
    ]);

    const conflict = dailyNoteConflictFor(
      workspace,
      pattern,
      new Date(2026, 8, 14, 15, 30)
    );

    expect(conflict.candidates).toHaveLength(2);
  });
});

describe('findPreviousDailyNote with a conflict decision', () => {
  const workspace = workspaceWith([
    '/workspace/journal/2026-09-14.md',
    '/workspace/old/journal/2026-09-14.md',
  ]);
  const before = new Date(2026, 8, 16);

  it('returns the note the decision picks among the ones claiming the date', () => {
    const previous = findPreviousDailyNote(workspace, pattern, before, () =>
      URI.file('/workspace/old/journal/2026-09-14.md')
    );

    expect(previous.path).toEqual('/workspace/old/journal/2026-09-14.md');
  });

  it('keeps the deterministic path order while the date is undecided', () => {
    const previous = findPreviousDailyNote(
      workspace,
      pattern,
      before,
      () => undefined
    );

    expect(previous.path).toEqual('/workspace/journal/2026-09-14.md');
  });

  it('ignores a decision naming a file that no longer claims the date', () => {
    const previous = findPreviousDailyNote(workspace, pattern, before, () =>
      URI.file('/workspace/journal/2026-09-14-deleted.md')
    );

    expect(previous.path).toEqual('/workspace/journal/2026-09-14.md');
  });

  it('decides from the date and the candidates claiming it', () => {
    const decide = vi.fn(() => undefined);

    findPreviousDailyNote(workspace, pattern, before, decide);

    expect(decide).toHaveBeenCalledWith(new Date(2026, 8, 14), [
      expect.objectContaining({ path: '/workspace/journal/2026-09-14.md' }),
      expect.objectContaining({ path: '/workspace/old/journal/2026-09-14.md' }),
    ]);
  });
});
