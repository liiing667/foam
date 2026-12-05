import { Resource } from '../model/note';
import { URI } from '../model/uri';
import { FoamWorkspace } from '../model/workspace';
import { PatternPart } from './daily-note-path-pattern';
import { dailyNoteDateMatcher } from './previous-daily-note';

/**
 * The notes that all claim the same daily-note date — what a workspace
 * migrated from elsewhere can hold when the same day was written in two
 * places. Until one of them is chosen (see {@link DailyNoteDecision}) the
 * date has no single daily note.
 */
export interface DailyNoteConflict {
  /** The day the notes claim, at local midnight. */
  date: Date;
  /** The notes claiming `date`, sorted by path so the order is stable. */
  candidates: Resource[];
}

/**
 * Which of the notes claiming a date is the daily note for it, or
 * `undefined` when the date is undecided. The daily-note directory, the
 * previous-note lookup and note creation all take the same decision, so
 * they agree on which file a date's note is.
 */
export type DailyNoteDecision = (
  date: Date,
  candidates: URI[]
) => URI | undefined;

const dayStart = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/**
 * The dates more than one note claims, oldest first. Returns nothing when
 * the workspace's daily notes cannot be read back from their paths (see
 * {@link dailyNoteDateMatcher}): then no date can be said to conflict.
 */
export function dailyNoteConflicts(
  workspace: FoamWorkspace,
  pattern: PatternPart[] | undefined
): DailyNoteConflict[] {
  const dateOf = dailyNoteDateMatcher(workspace, pattern);
  if (!dateOf) {
    return [];
  }
  const byDay = new Map<number, Resource[]>();
  // Sorted so each date's candidates come out in a stable path order
  for (const resource of workspace.list().sort(Resource.sortByPath)) {
    const date = dateOf(resource.uri);
    if (!date) {
      continue;
    }
    const day = dayStart(date);
    byDay.set(day, [...(byDay.get(day) ?? []), resource]);
  }
  return [...byDay.entries()]
    .filter(([, candidates]) => candidates.length > 1)
    .map(([day, candidates]) => ({ date: new Date(day), candidates }))
    .sort((a, b) => a.date.getTime() - b.date.getTime());
}

/**
 * The conflict for `date`, or `undefined` when at most one note claims it —
 * the common case, where there is nothing to decide.
 */
export function dailyNoteConflictFor(
  workspace: FoamWorkspace,
  pattern: PatternPart[] | undefined,
  date: Date
): DailyNoteConflict | undefined {
  const day = dayStart(date);
  return dailyNoteConflicts(workspace, pattern).find(
    conflict => conflict.date.getTime() === day
  );
}
