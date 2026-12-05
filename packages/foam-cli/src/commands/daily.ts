import path from 'node:path';

import { Config, FoamError, type URI } from '@foam/core';
import { loadWorkspaceFromDirectory } from '../support/filesystem';
import {
  parseArgs,
  getString,
  getFlag,
  resolveWorkspaceDir,
} from '../support/args';
import type { CliLogger, Format } from '../support/types';
import type { CommandRunResult } from '../support/with-telemetry';
import { dim, path as pathColor, success } from '../support/colors';
import { parseDateArg } from './daily-date';
import { resolveDailyNoteFile, type DailyNote } from './daily-note-resolver';
import { runDailyRecoveryCommand } from './daily-recovery';

// Kept as the public parser used by existing daily command tests/imports.
export { parseDateArg };

// ─── Help ─────────────────────────────────────────────────────────────────────

export const DAILY_HELP = `Usage: foam daily [options]

Show or create the daily note for a date.

Options:
  --date <YYYY-MM-DD>  Date (default: today)
  --create             Create the note if it doesn't exist
  --path-only          Print only the resolved path (for scripting)
  --trust              Allow a JavaScript template (daily-note.js) to execute.
                       Off by default — only opt in when you authored the
                       templates in this workspace yourself.
  --workspace <dir>    Workspace root (default: FOAM_WORKSPACE env var, then cwd)
  --format <fmt>       text (default) or json
  --help               Show this help

Run "foam daily recover --help" to backfill a missing date interval with a
resumable plan.
`;

// ─── Domain ───────────────────────────────────────────────────────────────────

// ─── Command runner ───────────────────────────────────────────────────────────

export async function runDailyCommand(
  argv: string[],
  logger: CliLogger
): Promise<CommandRunResult> {
  if (argv[0] === 'recover') {
    return runDailyRecoveryCommand(argv.slice(1), logger);
  }

  const parsed = parseArgs(argv);

  if (getFlag(parsed, 'help') || argv[0] === '--help' || argv[0] === '-h') {
    logger.info(DAILY_HELP);
    return 0;
  }

  const format: Format = (getString(parsed, 'format') as Format) ?? 'text';
  const workspaceDir = resolveWorkspaceDir(parsed);
  const dateStr = getString(parsed, 'date');
  const shouldCreate = getFlag(parsed, 'create');
  const pathOnly = getFlag(parsed, 'path-only');
  const isTrusted = getFlag(parsed, 'trust');

  const date = parseDateArg(dateStr);
  const { rootDir, rootUri, foam, dataStore, workspace } =
    await loadWorkspaceFromDirectory(workspaceDir);

  let note: DailyNote;
  try {
    note = await resolveDailyNoteFile(
      date,
      rootUri,
      foam,
      dataStore,
      Config,
      isTrusted
    );
  } catch (err) {
    if (err instanceof FoamError && err.code === 'untrusted_workspace') {
      logger.error(
        `${err.message}\n\nRe-run with --trust if you authored the template yourself.`
      );
      return 1;
    }
    throw err;
  }
  const noteUri = note.uri;
  const notePath = noteUri.toFsPath();

  let exists = await dataStore.exists(noteUri);
  // Telemetry state: we want to distinguish four scenarios on
  // `cli.command-invoked`:
  //   1. read-only lookup (`--create` not passed, or note already existed)
  //   2. created a new note using the user's daily-note template
  //   3. created a new note from the built-in `# title` fallback (no template)
  // `mode` reflects what actually happened (did we write a file this run),
  // not the user's intent — `--create` against an existing note resolves
  // to `open` because nothing was written.
  let wroteFile = false;

  if (shouldCreate && !exists) {
    try {
      await dataStore.write(noteUri, note.content);
    } catch (err) {
      // The note's path comes from the template's filepath, or the default.
      if (err instanceof FoamError && err.code === 'invalid_input') {
        throw new Error(
          `${err.message}. Check the daily note template's filepath.`
        );
      }
      throw err;
    }
    exists = true;
    wroteFile = true;
  }

  const relPath = path.relative(rootDir, notePath);

  // Get the Foam identifier if the note exists in the workspace
  const resource = workspace.find(noteUri);
  const id = resource
    ? workspace.getIdentifier(noteUri)
    : path.basename(notePath, '.md');

  if (pathOnly) {
    logger.info(notePath);
    return {
      exitCode: 0,
      telemetryProperties: buildTelemetryProperties(
        wroteFile,
        note.templateUri
      ),
    };
  }

  if (format === 'json') {
    logger.info(JSON.stringify({ id, uri: notePath, exists }, null, 2));
  } else {
    const status = exists ? success('[exists]') : dim('[does not exist]');
    logger.info(`${pathColor(relPath)}  ${status}`);
  }

  return {
    exitCode: 0,
    telemetryProperties: buildTelemetryProperties(wroteFile, note.templateUri),
  };
}

/**
 * Builds the `cli.command-invoked` extras for `daily`.
 *
 * Always emits `mode`: `create` when this invocation wrote a new daily
 * note, `open` otherwise (read-only lookup, or `--create` against an
 * existing note where nothing was written).
 *
 * When `mode === 'create'` and a user-configured daily-note template was
 * applied, also emits `template-type: 'daily-note'` and `template-format`
 * derived from the template extension. Omits the template-* pair on the
 * built-in `# title` fallback path (same as in `note create`).
 */
function buildTelemetryProperties(
  wroteFile: boolean,
  appliedTemplate: URI | undefined
): Record<string, string> {
  const props: Record<string, string> = {
    mode: wroteFile ? 'create' : 'open',
  };
  if (wroteFile && appliedTemplate) {
    const fsPath = appliedTemplate.toFsPath();
    props['template-type'] = 'daily-note';
    props['template-format'] = fsPath.endsWith('.js') ? 'js' : 'md';
  }
  return props;
}
