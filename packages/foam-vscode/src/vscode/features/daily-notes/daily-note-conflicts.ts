import { QuickPickItem, commands, window } from 'vscode';
import {
  DailyNoteConflict,
  DailyNoteDecision,
  FoamWorkspace,
  Resource,
  URI,
  formatIsoDate,
} from '@foam/core';
import { deleteFile, readFile, writeFile } from '../../services/editor';
import { toVsCodeUri } from '../../utils/vsc-utils';

/**
 * The slice of `Memento` the decisions need. Structural, so the workspace
 * state and a test double both satisfy it.
 */
export interface DecisionStore {
  get(key: string): Record<string, string> | undefined;
  update(key: string, value: Record<string, string>): PromiseLike<void>;
}

const DECISIONS_KEY = 'foam.dailyNote.decisions';

let store: DecisionStore | undefined;

/**
 * Binds the conflict decisions to the workspace state, where they survive
 * the window reloading. Called when the daily-notes feature activates.
 */
export function initDailyNoteDecisions(memento: DecisionStore) {
  store = memento;
}

const decisions = (): Record<string, string> =>
  store?.get(DECISIONS_KEY) ?? {};

/** The path chosen as `date`'s daily note, if one was chosen before. */
export function getDailyNoteDecision(date: Date): string | undefined {
  return decisions()[formatIsoDate(date)];
}

export async function saveDailyNoteDecision(
  date: Date,
  uri: URI
): Promise<void> {
  await store?.update(DECISIONS_KEY, {
    ...decisions(),
    [formatIsoDate(date)]: uri.path,
  });
}

/**
 * The saved conflict decisions as a {@link DailyNoteDecision}: the chosen
 * file when it still claims the date, `undefined` otherwise — a decision
 * that outlives its file (deleted, merged away) is simply gone.
 */
export const dailyNoteDecision: DailyNoteDecision = (date, candidates) => {
  const path = getDailyNoteDecision(date);
  return candidates.find(uri => uri.path === path);
};

/** Opens `uri` the way an existing note is opened. */
export async function openDailyNoteFile(uri: URI): Promise<void> {
  await commands.executeCommand('vscode.open', toVsCodeUri(uri));
}

interface CandidateItem extends QuickPickItem {
  uri?: URI;
  merge?: boolean;
}

/**
 * Asks how to settle `conflict`: which of the notes is the day's note, or
 * whether to merge them into one. Returns `undefined` when the user
 * cancels at either step — the decision can wait, and cancelling changes
 * nothing: both original files stay and no choice is saved.
 */
export async function askDailyNoteConflict(
  workspace: FoamWorkspace,
  conflict: DailyNoteConflict
): Promise<{ action: 'open' | 'merge'; uri: URI } | undefined> {
  const dateLabel = formatIsoDate(conflict.date);
  const candidate = (resource: Resource): CandidateItem => ({
    label: `$(file) ${workspace.relativePath(resource.uri)}`,
    uri: resource.uri,
  });
  const items: CandidateItem[] = [
    ...conflict.candidates.map(candidate),
    { label: '$(merge) Merge into one note…', merge: true },
  ];
  const item = await window.showQuickPick(items, {
    placeHolder: `${dateLabel} has ${conflict.candidates.length} daily notes — which one is the note for that day?`,
  });
  if (item?.merge) {
    const target = await window.showQuickPick(
      conflict.candidates.map(candidate),
      { placeHolder: `Merge the ${dateLabel} notes into…` }
    );
    return target?.uri ? { action: 'merge', uri: target.uri } : undefined;
  }
  return item?.uri ? { action: 'open', uri: item.uri } : undefined;
}

/**
 * Merges `others` into `target`: their content appended to it, then the
 * files removed. Runs only once the user has chosen the merge target —
 * until then both original files stay exactly where they are.
 */
export async function mergeDailyNotes(
  target: URI,
  others: URI[]
): Promise<void> {
  const contents = await Promise.all(
    [target, ...others].map(async uri => (await readFile(uri)) ?? '')
  );
  const merged =
    contents.map(content => content.trimEnd()).join('\n\n') + '\n';
  await writeFile(target, merged);
  await Promise.all(others.map(deleteFile));
}
