import {
  Config,
  IFoamConfig,
  URI,
  asAbsoluteUri,
  getDailyNoteTemplateCandidateUris,
  getTemplatesDir,
} from '@foam/core';
import { resolveDailyNote } from '@foam/core/scripting';
import type { loadWorkspaceFromDirectory } from '../support/filesystem';

export interface DailyNote {
  uri: URI;
  /** What a new note would contain. */
  content: string;
  /** The daily-note template; `undefined` when the workspace has none. */
  templateUri?: URI;
}

type LoadedWorkspace = Awaited<ReturnType<typeof loadWorkspaceFromDirectory>>;

/**
 * Resolve the daily note the way desktop Foam does: the template's
 * `filepath` when it has one, otherwise `journal/YYYY-MM-DD.md`. Refuses while
 * `foam.openDailyNote.*` settings Foam no longer reads would have placed it.
 */
export async function resolveDailyNoteFile(
  date: Date,
  rootUri: URI,
  foam: LoadedWorkspace['foam'],
  dataStore: LoadedWorkspace['dataStore'],
  config: IFoamConfig = Config,
  isTrusted: boolean
): Promise<DailyNote> {
  let templateUri: URI | undefined;
  for (const candidate of getDailyNoteTemplateCandidateUris(
    getTemplatesDir(rootUri)
  )) {
    if ((await dataStore.read(candidate)) !== null) {
      templateUri = candidate;
      break;
    }
  }

  const note = await resolveDailyNote(
    date,
    templateUri,
    foam,
    async uri => (await dataStore.read(uri)) ?? '',
    config.getLegacyDailyNoteSettings(),
    { locale: config.getDateLocale(), isTrusted }
  );
  const noteUri = asAbsoluteUri(note.filepath, foam.workspace.roots);
  return { uri: noteUri, content: note.content, templateUri };
}
