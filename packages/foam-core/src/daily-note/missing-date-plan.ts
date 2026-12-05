import type { URI } from '../model/uri';
import { formatIsoDate, parseIsoDate } from '../utils/date';

export const MISSING_DATE_PLAN_VERSION = 1 as const;
export const MISSING_DATE_PLAN_ID = 'missing-daily-notes';
export const MISSING_DATE_PLAN_DIRECTORY = '.foam/recovery';
export const MISSING_DATE_PLAN_FILENAME = 'missing-daily-notes.json';

/**
 * Lifecycle of one date in a recovery plan.
 *
 * - `planned`: the date belongs to the gap and no safe complete note is known.
 * - `failed`: an attempt failed; a later run may retry it.
 * - `in_progress`: the intended content fingerprint was persisted before an
 *   atomic publish, so a restart can identify a file renamed by the crashed run.
 * - `committed`: this process verified the complete file and recorded its hash.
 * - `recovered`: a restart found the complete file from an `in_progress` item.
 * - `preserved`: an existing or changed file belongs to the user and must not
 *   be overwritten.
 */
export type MissingDateItemStatus =
  | 'planned'
  | 'failed'
  | 'in_progress'
  | 'committed'
  | 'recovered'
  | 'preserved';

export interface MissingDatePlanItem {
  date: string;
  status: MissingDateItemStatus;
  /** Workspace-relative POSIX path of the daily note. */
  path?: string;
  /** Fingerprint of the content the runner intended to atomically publish. */
  expectedHash?: string;
  /** Fingerprint of the complete file verified at commit or recovery. */
  committedHash?: string;
  /** Fingerprint observed on disk during reconciliation. */
  observedHash?: string;
  /** File size in bytes when the adapter can provide it. */
  size?: number;
  attempts: number;
  reason?: string;
  createdAt: string;
  updatedAt: string;
  committedAt?: string;
}

export interface MissingDatePlan {
  version: typeof MISSING_DATE_PLAN_VERSION;
  id: typeof MISSING_DATE_PLAN_ID;
  createdAt: string;
  updatedAt: string;
  /** Inclusive calendar-day range covered by the plan. */
  from: string;
  to: string;
  items: MissingDatePlanItem[];
}

export interface DateFileObservation {
  date: string;
  path?: string;
  exists: boolean;
  hash?: string | null;
  size?: number | null;
}

export interface MissingDateTransition {
  date: string;
  from: MissingDateItemStatus;
  to: MissingDateItemStatus;
  reason?: string;
}

export interface ReconcileMissingDatePlanResult {
  plan: MissingDatePlan;
  changed: boolean;
  transitions: MissingDateTransition[];
}

export interface MissingDatePlanSummary {
  planned: number;
  failed: number;
  in_progress: number;
  committed: number;
  recovered: number;
  preserved: number;
  complete: number;
  remaining: number;
}

export interface MissingDateCalendarEntry {
  date: string;
  weekday: string;
  label: string;
  status: MissingDateItemStatus;
  exists: boolean;
  path?: string;
  reason?: string;
}

const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** Calendar-day projection using the same terminal statuses as the ledger. */
export function buildMissingDateCalendar(
  plan: MissingDatePlan
): MissingDateCalendarEntry[] {
  return plan.items.map(item => {
    const date = new Date(`${item.date}T00:00:00`);
    const exists =
      item.status === 'committed' ||
      item.status === 'recovered' ||
      item.status === 'preserved';
    return {
      date: item.date,
      weekday: WEEKDAYS[date.getDay()],
      label: `${MONTHS[date.getMonth()]} ${String(date.getDate()).padStart(
        2,
        '0'
      )}, ${date.getFullYear()}`,
      status: item.status,
      exists,
      path: item.path,
      reason: item.reason,
    };
  });
}

/** URI of the durable recovery ledger inside a workspace root. */
export function getMissingDatePlanUri(rootUri: URI): URI {
  return rootUri.joinPath(
    MISSING_DATE_PLAN_DIRECTORY,
    MISSING_DATE_PLAN_FILENAME
  );
}

/**
 * Lists every local calendar day in the inclusive `YYYY-MM-DD` interval.
 * Dates are local midnight and advances use `setDate`, so DST changes do not
 * skip or duplicate a calendar day.
 */
export function enumerateCalendarDates(
  fromKey: string,
  toKey: string
): string[] {
  const from = parseIsoDate(fromKey);
  const to = parseIsoDate(toKey);
  if (!from || !to) {
    throw new Error(
      `Invalid calendar date in range ${fromKey}..${toKey}; expected YYYY-MM-DD`
    );
  }
  if (from.getTime() > to.getTime()) {
    throw new Error(
      `Invalid date range ${fromKey}..${toKey}: from must be on or before to`
    );
  }

  const dates: string[] = [];
  const cursor = new Date(from);
  while (cursor.getTime() <= to.getTime()) {
    dates.push(formatIsoDate(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
}

function timestamp(now?: string): string {
  return now ?? new Date().toISOString();
}

function plannedItem(
  date: string,
  nowIso: string,
  observation?: DateFileObservation,
  path?: string
): MissingDatePlanItem {
  const targetPath = path ?? observation?.path;
  if (observation?.exists) {
    return {
      date,
      status: 'preserved',
      path: targetPath,
      observedHash: observation.hash ?? undefined,
      size: observation.size ?? undefined,
      attempts: 0,
      reason: 'preexisting-file',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }
  return {
    date,
    status: 'planned',
    path: targetPath,
    attempts: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export interface CreateMissingDatePlanOptions {
  from: string;
  to: string;
  now?: string;
  observations?: DateFileObservation[];
  /** Date → workspace-relative path, used when no observation carries one. */
  paths?: Record<string, string>;
}

/** Creates the persisted plan for one requested gap. */
export function createMissingDatePlan(
  options: CreateMissingDatePlanOptions
): MissingDatePlan {
  const nowIso = timestamp(options.now);
  const observations = new Map(
    (options.observations ?? []).map(observation => [
      observation.date,
      observation,
    ])
  );
  const items = enumerateCalendarDates(options.from, options.to).map(date =>
    plannedItem(date, nowIso, observations.get(date), options.paths?.[date])
  );
  return {
    version: MISSING_DATE_PLAN_VERSION,
    id: MISSING_DATE_PLAN_ID,
    createdAt: nowIso,
    updatedAt: nowIso,
    from: options.from,
    to: options.to,
    items,
  };
}

/** Adds requested dates to an existing ledger without losing task state. */
export function mergeMissingDateRange(
  plan: MissingDatePlan,
  range: { from: string; to: string; now?: string }
): MissingDatePlan {
  const nowIso = timestamp(range.now);
  const requestedDates = enumerateCalendarDates(range.from, range.to);
  const byDate = new Map(plan.items.map(item => [item.date, item]));
  for (const date of requestedDates) {
    if (!byDate.has(date)) {
      byDate.set(date, plannedItem(date, nowIso));
    }
  }
  const items = [...byDate.values()].sort((a, b) =>
    a.date.localeCompare(b.date)
  );
  return {
    ...plan,
    updatedAt: nowIso,
    from: minDateKey(plan.from, range.from),
    to: maxDateKey(plan.to, range.to),
    items,
  };
}

function minDateKey(a: string, b: string): string {
  return a.localeCompare(b) <= 0 ? a : b;
}

function maxDateKey(a: string, b: string): string {
  return a.localeCompare(b) >= 0 ? a : b;
}

function transition(
  item: MissingDatePlanItem,
  to: MissingDateItemStatus,
  reason?: string
): MissingDateTransition {
  return { date: item.date, from: item.status, to, reason };
}

function reconcileItem(
  item: MissingDatePlanItem,
  observation: DateFileObservation,
  nowIso: string
): { item: MissingDatePlanItem; transition?: MissingDateTransition } {
  const next: MissingDatePlanItem = { ...item, updatedAt: nowIso };
  if (observation.path) {
    next.path = observation.path;
  }
  if (observation.exists) {
    next.observedHash = observation.hash ?? undefined;
    if (observation.size != null) {
      next.size = observation.size;
    }
  }

  switch (item.status) {
    case 'committed':
    case 'recovered': {
      if (!observation.exists) {
        next.status = 'planned';
        next.reason = 'committed-file-missing';
        return {
          item: next,
          transition: transition(item, 'planned', next.reason),
        };
      }
      if (
        item.committedHash &&
        observation.hash &&
        observation.hash === item.committedHash
      ) {
        next.reason = undefined;
        return { item: next };
      }
      next.status = 'preserved';
      next.reason = 'content-changed-after-commit';
      return {
        item: next,
        transition: transition(item, 'preserved', next.reason),
      };
    }
    case 'in_progress': {
      if (!observation.exists) {
        next.status = 'planned';
        next.reason = 'interrupted-before-commit';
        return {
          item: next,
          transition: transition(item, 'planned', next.reason),
        };
      }
      if (item.expectedHash && observation.hash === item.expectedHash) {
        next.status = 'recovered';
        next.committedHash = item.expectedHash;
        next.committedAt = nowIso;
        next.reason = 'complete-file-after-restart';
        return {
          item: next,
          transition: transition(item, 'recovered', next.reason),
        };
      }
      next.status = 'preserved';
      next.reason = 'unverified-existing-file';
      return {
        item: next,
        transition: transition(item, 'preserved', next.reason),
      };
    }
    case 'preserved': {
      if (!observation.exists) {
        next.status = 'planned';
        next.reason = 'preserved-file-missing';
        return {
          item: next,
          transition: transition(item, 'planned', next.reason),
        };
      }
      next.reason = item.reason ?? 'preexisting-file';
      return { item: next };
    }
    case 'failed':
    case 'planned':
    default: {
      if (observation.exists) {
        if (
          item.committedHash &&
          observation.hash &&
          observation.hash === item.committedHash
        ) {
          next.status = 'recovered';
          next.committedAt = nowIso;
          next.reason = 'complete-file-after-restart';
          return {
            item: next,
            transition: transition(item, 'recovered', next.reason),
          };
        }
        next.status = 'preserved';
        next.reason = 'preexisting-file';
        return {
          item: next,
          transition: transition(item, 'preserved', next.reason),
        };
      }
      next.status = item.status === 'failed' ? 'failed' : 'planned';
      return { item: next };
    }
  }
}

/**
 * Reconciles durable task states with files observed on disk. The plan is the
 * task ledger; a complete matching daily-note file is the commit marker.
 */
export function reconcileMissingDatePlan(
  plan: MissingDatePlan,
  observations: DateFileObservation[],
  now: string
): ReconcileMissingDatePlanResult {
  const observationsByDate = new Map(
    observations.map(observation => [observation.date, observation])
  );
  const transitions: MissingDateTransition[] = [];
  const items = plan.items.map(item => {
    const observation = observationsByDate.get(item.date);
    if (!observation) {
      return { ...item };
    }
    const reconciled = reconcileItem(item, observation, now);
    if (reconciled.transition) {
      transitions.push(reconciled.transition);
    }
    return reconciled.item;
  });

  return {
    plan: { ...plan, items, updatedAt: now },
    changed: transitions.length > 0,
    transitions,
  };
}

/** Items a runner may create in this process: new work and retried failures. */
export function pendingMissingDateItems(
  plan: MissingDatePlan
): MissingDatePlanItem[] {
  return plan.items.filter(
    item => item.status === 'planned' || item.status === 'failed'
  );
}

export function summarizeMissingDatePlan(
  plan: MissingDatePlan
): MissingDatePlanSummary {
  const summary: MissingDatePlanSummary = {
    planned: 0,
    failed: 0,
    in_progress: 0,
    committed: 0,
    recovered: 0,
    preserved: 0,
    complete: 0,
    remaining: 0,
  };
  for (const item of plan.items) {
    summary[item.status] += 1;
  }
  summary.complete = summary.committed + summary.recovered;
  summary.remaining = summary.planned + summary.failed;
  return summary;
}
