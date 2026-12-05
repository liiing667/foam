import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import {
  Config,
  buildMissingDateCalendar,
  getMissingDatePlanUri,
  recoverMissingDailyDates,
  type MissingDatePlan,
  type MissingDatePlanStore,
  type MissingDateCalendarEntry,
} from '@foam/core';

import {
  getFlag,
  getString,
  parseArgs,
  resolveWorkspaceDir,
} from '../support/args';
import type { CliLogger, Format } from '../support/types';
import type { CommandRunResult } from '../support/with-telemetry';
import { loadWorkspaceFromDirectory } from '../support/filesystem';
import { writeFileAtomic } from '../support/atomic-file';
import { parseDateArg } from './daily-date';
import { resolveDailyNoteFile } from './daily-note-resolver';

export const DAILY_RECOVERY_HELP = `Usage: foam daily recover [options]

Create a resumable plan for every date in a missing daily-note interval and
fill the remaining items. The plan is persisted before writing; each note is
published atomically and a complete verified file is the commit marker.

Options:
  --from <YYYY-MM-DD>  First date in the inclusive gap (required)
  --to <YYYY-MM-DD>    Last date (default: --now or today)
  --now <YYYY-MM-DD>   Startup/clock date used for the default end date
  --plan <path>       Plan JSON path (default: .foam/recovery/missing-daily-notes.json)
  --trust              Allow a JavaScript daily template (daily-note.js) to execute
  --workspace <dir>    Workspace root (default: FOAM_WORKSPACE env var, then cwd)
  --format <fmt>       text (default) or json
  --help               Show this help
`;

export interface DailyCalendarEntry extends MissingDateCalendarEntry {
  icon: '$(calendar)' | '$(new-file)';
}

/** Calendar-picker projection for the same date/status the recovery ledger uses. */
export function buildDailyCalendar(
  plan: MissingDatePlan
): DailyCalendarEntry[] {
  return buildMissingDateCalendar(plan).map(entry => ({
    ...entry,
    icon: entry.exists ? '$(calendar)' : '$(new-file)',
  }));
}

class AtomicJsonPlanStore implements MissingDatePlanStore {
  constructor(private readonly planPath: string) {}

  async read(): Promise<MissingDatePlan | undefined> {
    let text: string;
    try {
      text = await fs.readFile(this.planPath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return undefined;
      }
      throw error;
    }

    let plan: MissingDatePlan;
    try {
      plan = JSON.parse(text) as MissingDatePlan;
    } catch (error) {
      throw new Error(
        `Recovery plan is not valid JSON: ${this.planPath}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
    if (plan.version !== 1 || !Array.isArray(plan.items)) {
      throw new Error(
        `Recovery plan has an unsupported format: ${this.planPath}`
      );
    }
    return plan;
  }

  async write(plan: MissingDatePlan): Promise<void> {
    await writeFileAtomic(this.planPath, JSON.stringify(plan, null, 2) + '\n');
  }
}

export async function runDailyRecoveryCommand(
  argv: string[],
  logger: CliLogger
): Promise<CommandRunResult> {
  const parsed = parseArgs(argv);

  if (getFlag(parsed, 'help') || argv[0] === '--help' || argv[0] === '-h') {
    logger.info(DAILY_RECOVERY_HELP);
    return 0;
  }

  const format: Format = (getString(parsed, 'format') as Format) ?? 'text';
  const workspaceDir = resolveWorkspaceDir(parsed);
  const now = getString(parsed, 'now')
    ? parseDateArg(getString(parsed, 'now'))
    : new Date();
  const to = getString(parsed, 'to')
    ? parseDateArg(getString(parsed, 'to'))
    : now;
  const fromString = getString(parsed, 'from');
  if (!fromString) {
    throw new Error(
      'Missing --from <YYYY-MM-DD>. Example: foam daily recover --from 2026-12-03 --to 2026-12-05'
    );
  }
  const from = parseDateArg(fromString);
  if (from.getTime() > to.getTime()) {
    throw new Error('--from must be on or before --to');
  }
  const isTrusted = getFlag(parsed, 'trust');

  const { rootDir, rootUri, foam, dataStore } =
    await loadWorkspaceFromDirectory(workspaceDir);

  const defaultPlanPath = getMissingDatePlanUri(rootUri).toFsPath();
  const planOption = getString(parsed, 'plan');
  const planPath = planOption
    ? path.resolve(rootDir, planOption)
    : defaultPlanPath;
  const planStore = new AtomicJsonPlanStore(planPath);
  const fingerprint = (content: string) =>
    crypto.createHash('sha256').update(content, 'utf8').digest('hex');

  const report = await recoverMissingDailyDates({
    rootUri,
    from,
    to,
    now,
    planStore,
    files: {
      exists: uri => dataStore.exists(uri),
      readText: uri => dataStore.read(uri),
      writeAtomic: (uri, content) => dataStore.writeAtomic(uri, content),
    },
    resolver: {
      resolveNote: date =>
        resolveDailyNoteFile(date, rootUri, foam, dataStore, Config, isTrusted),
      afterNoteCommitted: async uri => {
        await foam.workspace.fetchAndSet(uri);
      },
    },
    fingerprint,
  });

  const calendar = buildDailyCalendar(report.plan);
  if (format === 'json') {
    logger.info(
      JSON.stringify(
        {
          planPath: path.relative(rootDir, planPath),
          ...report,
          calendar,
        },
        null,
        2
      )
    );
  } else {
    const summary = report.summary;
    logger.info(
      `Recovery ${report.plan.from}..${report.plan.to}: ${summary.complete} committed/recovered, ${summary.preserved} preserved, ${summary.remaining} remaining, ${summary.failed} failed.`
    );
    for (const result of report.results) {
      const marker =
        result.outcome === 'created'
          ? '+'
          : result.outcome === 'failed'
            ? '!'
            : result.outcome === 'preserved'
              ? '='
              : '✓';
      logger.info(
        `${marker} ${result.date} ${result.path ?? ''} [${result.status}${
          result.reason ? ` ${result.reason}` : ''
        }]`
      );
    }
    logger.info(`Plan: ${path.relative(rootDir, planPath)}`);
  }

  return {
    exitCode: report.summary.failed > 0 ? 1 : 0,
    telemetryProperties: {
      recoveryItems: String(report.plan.items.length),
      recoveryComplete: String(report.summary.complete),
      recoveryPreserved: String(report.summary.preserved),
      recoveryFailed: String(report.summary.failed),
    },
  };
}
