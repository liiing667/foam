/* @unit-ready */
import { commands, window } from 'vscode';
import dayjs from 'dayjs';
import { dailyNoteConflictFor, partsFromTemplateFilepath } from '@foam/core';
import { createDailyNoteIfNotExists } from './daily-note-service';
import {
  getDailyNoteDecision,
  initDailyNoteDecisions,
} from './daily-note-conflicts';
import {
  cleanWorkspace,
  closeEditors,
  createFile,
  deleteFile,
  makeFoamMock,
  showInEditor,
  waitForNoteInFoamWorkspace,
} from '../../../test/test-utils-vscode';
import { createTestNote } from '../../../test/test-utils';
import { fileExists, readFile } from '../../services/editor';

// The migrated-workspace situation: the same day was written in two places,
// and the template's relative filepath matches both.
const RELATIVE_FILEPATH_TEMPLATE = `---
foam_template:
  filepath: 'journal/\${FOAM_DATE_YEAR}-\${FOAM_DATE_MONTH}-\${FOAM_DATE_DATE}.md'
---
Previous: [[\${FOAM_PREVIOUS_DAILY_NOTE}]]
`;

const PATTERN = partsFromTemplateFilepath(
  'journal/${FOAM_DATE_YEAR}-${FOAM_DATE_MONTH}-${FOAM_DATE_DATE}.md'
);

const DAILY_NOTE_TEMPLATE = ['.foam', 'templates', 'daily-note.md'];
const CONFLICT_DATE = new Date(2022, 0, 10);

/** A workspace state that survives re-initialisation, the way the real one
 * survives the window reloading. */
const persisted: Record<string, Record<string, string>> = {};
const newStore = () => ({
  get: (key: string) => persisted[key],
  update: async (key: string, value: Record<string, string>) => {
    persisted[key] = value;
  },
});

const createConflict = async () => {
  const template = await createFile(
    RELATIVE_FILEPATH_TEMPLATE,
    DAILY_NOTE_TEMPLATE
  );
  const kept = await createFile('# New\n', ['journal', '2022-01-10.md']);
  const migrated = await createFile('# Old\n', [
    'old',
    'journal',
    '2022-01-10.md',
  ]);
  const foam = makeFoamMock();
  for (const file of [kept, migrated]) {
    foam.workspace.set(createTestNote({ uri: file.uri.path }));
  }
  return { template, kept, migrated, foam };
};

const picking = (choose: (items: any[]) => any) =>
  vi
    .spyOn(window, 'showQuickPick')
    .mockImplementation(async (items: any) => choose(items as any[]));

describe('Daily note date conflicts', () => {
  beforeEach(() => {
    for (const key of Object.keys(persisted)) {
      delete persisted[key];
    }
    initDailyNoteDecisions(newStore());
  });

  it('cancelling a merge keeps both original files and saves no decision', async () => {
    const { template, kept, migrated, foam } = await createConflict();

    // choose "Merge into one note…", then cancel the merge target prompt
    const spy = vi
      .spyOn(window, 'showQuickPick')
      .mockImplementationOnce(async (items: any) =>
        (items as any[]).find(item => item.merge)
      )
      .mockImplementationOnce(async () => undefined);

    const result = await createDailyNoteIfNotExists(CONFLICT_DATE, foam);

    expect(result).toBeUndefined();
    // the directory still holds both original files, untouched
    expect(await fileExists(kept.uri)).toBe(true);
    expect(await fileExists(migrated.uri)).toBe(true);
    expect(await readFile(kept.uri)).toBe('# New\n');
    expect(await readFile(migrated.uri)).toBe('# Old\n');
    expect(
      dailyNoteConflictFor(foam.workspace, PATTERN, CONFLICT_DATE)?.candidates
    ).toHaveLength(2);
    // and no choice was saved
    expect(getDailyNoteDecision(CONFLICT_DATE)).toBeUndefined();

    spy.mockRestore();
    await deleteFile(template.uri);
  });

  it('asks which note the date has, offering every candidate and a merge', async () => {
    const { template, foam } = await createConflict();

    const spy = picking(() => undefined);
    await createDailyNoteIfNotExists(CONFLICT_DATE, foam);

    const items = spy.mock.calls[0][0] as any[];
    expect(items.filter(item => item.uri)).toHaveLength(2);
    expect(items.some(item => item.merge)).toBe(true);

    spy.mockRestore();
    await deleteFile(template.uri);
  });

  it('keeps opening the chosen note after the window reloads, without asking again', async () => {
    const { template, migrated, foam } = await createConflict();

    const spy = picking(items =>
      items.find(item => item.uri?.path.endsWith('old/journal/2022-01-10.md'))
    );
    const first = await createDailyNoteIfNotExists(CONFLICT_DATE, foam);
    expect(first).toEqual({ didCreateFile: false, uri: migrated.uri });
    expect(getDailyNoteDecision(CONFLICT_DATE)).toBe(migrated.uri.path);
    spy.mockRestore();

    // the window reloads: the feature re-initialises from the same
    // workspace state, and the choice is still there
    initDailyNoteDecisions(newStore());
    const askingAgain = vi
      .spyOn(window, 'showQuickPick')
      .mockImplementation(async () => {
        throw new Error('should not ask again');
      });

    const second = await createDailyNoteIfNotExists(CONFLICT_DATE, foam);
    expect(second).toEqual({ didCreateFile: false, uri: migrated.uri });
    expect(askingAgain).not.toHaveBeenCalled();

    askingAgain.mockRestore();
    await deleteFile(template.uri);
  });

  it('links the previous daily note to the chosen file', async () => {
    const { template, kept, migrated, foam } = await createConflict();
    const spy = picking(items =>
      items.find(item => item.uri?.path.endsWith('old/journal/2022-01-10.md'))
    );
    await createDailyNoteIfNotExists(CONFLICT_DATE, foam);
    spy.mockRestore();

    const result = await createDailyNoteIfNotExists(
      new Date(2022, 0, 12),
      foam
    );
    const doc = await showInEditor(result.uri);

    const chosen = foam.workspace.getIdentifier(migrated.uri);
    expect(chosen).not.toEqual(foam.workspace.getIdentifier(kept.uri));
    expect(doc.editor.document.getText()).toContain(`Previous: [[${chosen}]]`);

    await deleteFile(template.uri);
    await deleteFile(result.uri);
  });

  it('marks the date several notes claim in the date picker', async () => {
    const yesterday = dayjs().subtract(1, 'day');
    const name = yesterday.format('YYYY-MM-DD');
    const template = await createFile(
      RELATIVE_FILEPATH_TEMPLATE,
      DAILY_NOTE_TEMPLATE
    );
    const a = await createFile('# A\n', ['journal', `${name}.md`]);
    const b = await createFile('# B\n', ['old', 'journal', `${name}.md`]);
    await waitForNoteInFoamWorkspace(a.uri);
    await waitForNoteInFoamWorkspace(b.uri);

    const spy = vi
      .spyOn(window, 'showQuickPick')
      .mockImplementationOnce(async () => undefined);
    await commands.executeCommand('foam-vscode.open-daily-note-for-date');

    const items = spy.mock.calls[0][0] as any[];
    const item = items.find(i =>
      i.label.includes(yesterday.format('MMM DD, YYYY'))
    );
    expect(item.description).toBe('$(warning) 2 notes');

    spy.mockRestore();
    await deleteFile(template.uri);
  });

  afterAll(async () => {
    await cleanWorkspace();
    await closeEditors();
  });
});
