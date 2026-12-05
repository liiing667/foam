import { ExtensionContext, commands, window, QuickPickItem } from 'vscode';
import { openDailyNoteFor } from './daily-note-service';
import {
  DailyNoteConflict,
  FoamWorkspace,
  dailyNoteConflicts,
  dailyNotePattern,
  formatIsoDate,
} from '@foam/core';
import { range } from 'lodash';
import dayjs from 'dayjs';
import { Foam } from '@foam/core';
import { getDailyNoteTemplateUri } from '../../services/template-service';
import { readFile } from '../../services/editor';
import { TemplateLoader } from '@foam/core/scripting';

export default async function activate(
  context: ExtensionContext,
  foamPromise: Promise<Foam>
) {
  context.subscriptions.push(
    commands.registerCommand(
      'foam-vscode.open-daily-note-for-date',
      async () => {
        const foam = await foamPromise;
        const templateUri = await getDailyNoteTemplateUri();
        // Loading a JavaScript template runs it, and its notes are assumed
        // to be named the default way anyway
        const template =
          templateUri && !templateUri.path.endsWith('.js')
            ? await new TemplateLoader(readFile, false).loadTemplate(
                templateUri
              )
            : undefined;
        const conflicts = dailyNoteConflicts(
          foam.workspace,
          dailyNotePattern(template)
        );
        const date = await window
          .showQuickPick<DateItem>(
            generateDateItems(foam.workspace, conflicts),
            {
              placeHolder: 'Choose or type a date (YYYY-MM-DD)',
              matchOnDescription: true,
              matchOnDetail: true,
            }
          )
          .then(item => {
            return item?.date;
          });
        return openDailyNoteFor(date, await foamPromise);
      }
    )
  );
}

class DateItem implements QuickPickItem {
  public label: string;
  public detail: string;
  public description: string;
  public alwaysShow?: boolean;
  constructor(
    public date: Date,
    offset: number,
    public exists: boolean,
    conflicts = 0
  ) {
    const icon = exists ? '$(calendar)' : '$(new-file)';
    this.label = `${icon} ${dayjs(date).format('MMM DD, YYYY')}`;
    if (conflicts > 1) {
      this.description = `$(warning) ${conflicts} notes`;
    }
    this.detail = dayjs(date).format('dddd');
    if (offset === 0) {
      this.detail = 'Today';
    } else if (offset === -1) {
      this.detail = 'Yesterday';
    } else if (offset === 1) {
      this.detail = 'Tomorrow';
    } else if (offset > -8 && offset < -1) {
      this.detail = `Last ${dayjs(date).format('dddd')}`;
    } else if (offset > 1 && offset < 8) {
      this.detail = `Next ${dayjs(date).format('dddd')}`;
    }
  }
}

function generateDateItems(
  ws: FoamWorkspace,
  conflicts: DailyNoteConflict[] = []
): DateItem[] {
  const conflictsByDay = new Map(
    conflicts.map(conflict => [
      formatIsoDate(conflict.date),
      conflict.candidates.length,
    ])
  );
  const items = [
    ...range(0, 32), // next month
    ...range(-31, 0), // last month
  ].map(offset => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    // TODO this is only compatible with default settings as it would
    // be otherwise hard to "guess" the daily note path
    // Ideally we would read the daily note path from the config or template to properly match
    const noteBasename = dayjs(date).format('YYYY-MM-DD');
    const exists = ws.find(noteBasename) ? true : false;
    return new DateItem(
      date,
      offset,
      exists,
      conflictsByDay.get(formatIsoDate(date)) ?? 0
    );
  });

  return items;
}
