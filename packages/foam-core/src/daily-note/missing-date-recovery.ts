import type { URI } from '../model/uri';
import { formatIsoDate, parseIsoDate } from '../utils/date';
import { relativeTo } from '../utils/path';
import {
  createMissingDatePlan,
  enumerateCalendarDates,
  mergeMissingDateRange,
  pendingMissingDateItems,
  reconcileMissingDatePlan,
  summarizeMissingDatePlan,
  type DateFileObservation,
  type MissingDatePlan,
  type MissingDatePlanItem,
  type MissingDatePlanSummary,
  type MissingDateItemStatus,
} from './missing-date-plan';

/** Durable ledger storage; adapters persist the JSON atomically. */
export interface MissingDatePlanStore {
  read(): Promise<MissingDatePlan | undefined>;
  write(plan: MissingDatePlan): Promise<void>;
}

/** Filesystem operations the recovery orchestrator needs. */
export interface MissingDateFileGateway {
  exists(uri: URI): Promise<boolean>;
  readText(uri: URI): Promise<string | null>;
  /** Must publish only a complete file, via temp file and atomic rename. */
  writeAtomic(uri: URI, content: string): Promise<void>;
}

/** Resolves the exact target and rendered content for one calendar date. */
export interface MissingDateNoteResolver {
  resolveNote(date: Date): Promise<{ uri: URI; content: string }>;
  /** Lets an adapter index a note created during this run. */
  afterNoteCommitted?(uri: URI): Promise<void> | void;
}

export type MissingDateRecoveryOutcome =
  | 'created'
  | 'recovered'
  | 'preserved'
  | 'complete'
  | 'failed'
  | 'pending';

export interface MissingDateRecoveryItemResult {
  date: string;
  status: MissingDateItemStatus;
  outcome: MissingDateRecoveryOutcome;
  path?: string;
  reason?: string;
  error?: string;
}

export interface MissingDateRecoveryReport {
  plan: MissingDatePlan;
  results: MissingDateRecoveryItemResult[];
  summary: MissingDatePlanSummary;
}

export interface RecoverMissingDailyDatesOptions {
  rootUri: URI;
  from: Date;
  to: Date;
  now?: Date;
  planStore: MissingDatePlanStore;
  files: MissingDateFileGateway;
  resolver: MissingDateNoteResolver;
  /** Stable content fingerprint used to identify a complete commit marker. */
  fingerprint: (content: string) => string;
}

function workspaceRelativePath(rootUri: URI, uri: URI): string {
  return relativeTo(uri.path, rootUri.path);
}

async function observeDateFile(
  rootUri: URI,
  date: string,
  uri: URI,
  files: MissingDateFileGateway,
  fingerprint: (content: string) => string
): Promise<DateFileObservation> {
  const path = workspaceRelativePath(rootUri, uri);
  if (!(await files.exists(uri))) {
    return { date, path, exists: false };
  }
  const content = await files.readText(uri);
  return {
    date,
    path,
    exists: true,
    hash: content === null ? null : fingerprint(content),
  };
}

function outcomeForItem(
  item: MissingDatePlanItem,
  outcome?: MissingDateRecoveryOutcome
): MissingDateRecoveryItemResult {
  return {
    date: item.date,
    status: item.status,
    outcome: outcome ?? outcomeForStatus(item.status),
    path: item.path,
    reason: item.reason,
  };
}

function outcomeForStatus(
  status: MissingDateItemStatus
): MissingDateRecoveryOutcome {
  switch (status) {
    case 'committed':
      return 'complete';
    case 'recovered':
      return 'recovered';
    case 'preserved':
      return 'preserved';
    case 'failed':
      return 'failed';
    default:
      return 'pending';
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Builds or resumes the durable missing-date plan and fills only remaining
 * safe items. Existing files and hash-changed committed notes are preserved.
 */
export async function recoverMissingDailyDates(
  options: RecoverMissingDailyDatesOptions
): Promise<MissingDateRecoveryReport> {
  const { rootUri, from, to, planStore, files, resolver, fingerprint } =
    options;
  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const fromKey = formatIsoDate(from);
  const toKey = formatIsoDate(to);
  const dates = enumerateCalendarDates(fromKey, toKey);

  // Resolve targets before persisting the ledger so the plan records the same
  // location the adapter will use. The content rendered here is discarded:
  // each item is resolved again in order after earlier notes are indexed, so
  // template variables such as the previous daily note see the new chain.
  const targets = new Map<string, { uri: URI; content: string }>();
  for (const date of dates) {
    targets.set(date, await resolver.resolveNote(parseIsoDate(date)!));
  }
  const initialObservations = await Promise.all(
    dates.map(date =>
      observeDateFile(rootUri, date, targets.get(date)!.uri, files, fingerprint)
    )
  );

  let plan = await planStore.read();
  if (!plan) {
    plan = createMissingDatePlan({
      from: fromKey,
      to: toKey,
      now: nowIso,
      observations: initialObservations,
    });
  } else {
    plan = mergeMissingDateRange(plan, {
      from: fromKey,
      to: toKey,
      now: nowIso,
    });
    plan = reconcileMissingDatePlan(plan, initialObservations, nowIso).plan;
  }
  await planStore.write(plan);

  const outcomes = new Map<string, MissingDateRecoveryItemResult>();
  for (const item of plan.items) {
    if (
      item.status === 'preserved' ||
      item.status === 'recovered' ||
      item.status === 'committed'
    ) {
      outcomes.set(item.date, outcomeForItem(item));
    }
  }

  for (const item of pendingMissingDateItems(plan)) {
    const date = item.date;
    try {
      const dateObject = parseIsoDate(date);
      if (!dateObject) {
        throw new Error(`Invalid planned date ${date}`);
      }

      const resolved = await resolver.resolveNote(dateObject);
      const observation = await observeDateFile(
        rootUri,
        date,
        resolved.uri,
        files,
        fingerprint
      );
      plan = reconcileMissingDatePlan(plan, [observation], nowIso).plan;
      await planStore.write(plan);

      const current = plan.items.find(candidate => candidate.date === date);
      if (!current) {
        throw new Error(`Planned item disappeared for ${date}`);
      }
      if (
        current.status === 'preserved' ||
        current.status === 'recovered' ||
        current.status === 'committed'
      ) {
        outcomes.set(date, outcomeForItem(current));
        continue;
      }

      const contentHash = fingerprint(resolved.content);
      current.status = 'in_progress';
      current.path = observation.path;
      current.expectedHash = contentHash;
      current.attempts += 1;
      current.reason = undefined;
      current.updatedAt = nowIso;
      plan.updatedAt = nowIso;
      await planStore.write(plan);

      await files.writeAtomic(resolved.uri, resolved.content);
      const verifiedContent = await files.readText(resolved.uri);
      if (verifiedContent !== resolved.content) {
        throw new Error(`Complete-file verification failed for ${date}`);
      }
      await resolver.afterNoteCommitted?.(resolved.uri);

      current.status = 'committed';
      current.committedHash = contentHash;
      current.observedHash = contentHash;
      current.committedAt = nowIso;
      current.reason = undefined;
      current.updatedAt = nowIso;
      plan.updatedAt = nowIso;
      await planStore.write(plan);

      outcomes.set(date, outcomeForItem(current, 'created'));
    } catch (error) {
      const current = plan.items.find(candidate => candidate.date === date);
      const reason = errorMessage(error);
      if (current) {
        current.status = 'failed';
        current.reason = reason;
        current.updatedAt = nowIso;
        if (current.attempts === 0) {
          current.attempts = 1;
        }
        plan.updatedAt = nowIso;
        await planStore.write(plan);
      }
      outcomes.set(date, {
        date,
        status: 'failed',
        outcome: 'failed',
        path: current?.path,
        reason,
        error: reason,
      });
    }
  }

  const results = plan.items.map(
    item => outcomes.get(item.date) ?? outcomeForItem(item)
  );
  return {
    plan,
    results,
    summary: summarizeMissingDatePlan(plan),
  };
}
