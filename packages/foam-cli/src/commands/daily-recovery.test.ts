import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

import { runDailyRecoveryCommand } from './daily-recovery';
import { runDailyCommand } from './daily';
import { TestLogger, withTmpWorkspace } from '../test/test-utils';
import type { CommandRunResult } from '../support/with-telemetry';

function exitCodeOf(result: CommandRunResult): number {
  return typeof result === 'number' ? result : result.exitCode;
}

function jsonLog(logger: TestLogger): any {
  const line = logger.logs.find(log => log.trimStart().startsWith('{'));
  if (!line) {
    throw new Error(`No JSON log in: ${logger.logs.join('\n')}`);
  }
  return JSON.parse(line);
}

function listTempFiles(rootDir: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith('.tmp') || entry.name.startsWith('.')) {
        found.push(path.relative(rootDir, full));
      }
    }
  };
  walk(rootDir);
  return found;
}

const recoveryArgs = (rootDir: string, extra: string[] = []) => [
  'recover',
  '--from',
  '2026-12-03',
  '--to',
  '2026-12-05',
  '--now',
  '2026-12-05',
  '--workspace',
  rootDir,
  '--format',
  'json',
  ...extra,
];

describe('foam daily recover', () => {
  it('enumerates the whole gap, persists the plan, creates remaining notes, and preserves user edits', () =>
    withTmpWorkspace(
      {
        '.foam/templates/daily-note.md': [
          '---',
          'foam_template:',
          '  filepath: "journal/${FOAM_DATE_YEAR}-${FOAM_DATE_MONTH}-${FOAM_DATE_DATE}.md"',
          '---',
          '# ${FOAM_TITLE}',
          '',
          'Previous: [[${FOAM_PREVIOUS_DAILY_NOTE:none}]]',
          '',
          '- [ ] Recover ${FOAM_TITLE}',
          '',
        ].join('\n'),
        'journal/2026-12-02.md': '# 2026-12-02\n\nLast note before offline.\n',
        'journal/2026-12-04.md': [
          '# 2026-12-04',
          '',
          '- [x] User task completed while offline',
          '- [ ] User-edited date must stay untouched',
          '',
        ].join('\n'),
      },
      async ({ rootDir }) => {
        const logger = new TestLogger();
        const result = await runDailyCommand(recoveryArgs(rootDir), logger);

        expect(exitCodeOf(result)).toBe(0);
        const report = jsonLog(logger);

        expect(report.plan.items.map((item: any) => item.date)).toEqual([
          '2026-12-03',
          '2026-12-04',
          '2026-12-05',
        ]);
        expect(report.plan.items.map((item: any) => item.status)).toEqual([
          'committed',
          'preserved',
          'committed',
        ]);
        expect(report.summary).toMatchObject({
          committed: 2,
          preserved: 1,
          complete: 2,
          remaining: 0,
          failed: 0,
        });

        const note3 = path.join(rootDir, 'journal', '2026-12-03.md');
        const note4 = path.join(rootDir, 'journal', '2026-12-04.md');
        const note5 = path.join(rootDir, 'journal', '2026-12-05.md');
        expect(fs.readFileSync(note3, 'utf8')).toContain(
          'Previous: [[2026-12-02]]'
        );
        expect(fs.readFileSync(note5, 'utf8')).toContain(
          'Previous: [[2026-12-04]]'
        );
        expect(fs.readFileSync(note4, 'utf8')).toBe(
          [
            '# 2026-12-04',
            '',
            '- [x] User task completed while offline',
            '- [ ] User-edited date must stay untouched',
            '',
          ].join('\n')
        );

        const planPath = path.join(
          rootDir,
          '.foam',
          'recovery',
          'missing-daily-notes.json'
        );
        expect(fs.existsSync(planPath)).toBe(true);
        const persistedPlan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
        expect(persistedPlan.version).toBe(1);
        expect(persistedPlan.items).toHaveLength(3);
        expect(listTempFiles(rootDir)).toEqual([]);

        expect(report.calendar).toEqual([
          expect.objectContaining({
            date: '2026-12-03',
            exists: true,
            icon: '$(calendar)',
            status: 'committed',
          }),
          expect.objectContaining({
            date: '2026-12-04',
            exists: true,
            icon: '$(calendar)',
            status: 'preserved',
          }),
          expect.objectContaining({
            date: '2026-12-05',
            exists: true,
            icon: '$(calendar)',
            status: 'committed',
          }),
        ]);

        const rerunLogger = new TestLogger();
        const rerun = await runDailyRecoveryCommand(
          [
            '--from',
            '2026-12-03',
            '--to',
            '2026-12-05',
            '--now',
            '2026-12-05',
            '--workspace',
            rootDir,
            '--format',
            'json',
          ],
          rerunLogger
        );
        expect(exitCodeOf(rerun)).toBe(0);
        const rerunReport = jsonLog(rerunLogger);
        expect(rerunReport.results.map((item: any) => item.outcome)).toEqual([
          'complete',
          'preserved',
          'complete',
        ]);
        expect(rerunReport.plan.items).toHaveLength(3);
        expect(fs.readFileSync(note4, 'utf8')).toContain(
          'User-edited date must stay untouched'
        );
        expect(listTempFiles(rootDir)).toEqual([]);
      }
    ));

  it('recovers a complete note after a restart whose plan item was still in_progress', () =>
    withTmpWorkspace(
      {
        'journal/2026-12-03.md': '# 2026-12-03\n',
      },
      async ({ rootDir }) => {
        const contentHash = crypto
          .createHash('sha256')
          .update('# 2026-12-03\n', 'utf8')
          .digest('hex');
        const planDir = path.join(rootDir, '.foam', 'recovery');
        fs.mkdirSync(planDir, { recursive: true });
        fs.writeFileSync(
          path.join(planDir, 'missing-daily-notes.json'),
          JSON.stringify({
            version: 1,
            id: 'missing-daily-notes',
            createdAt: '2026-12-06T01:30:00.000Z',
            updatedAt: '2026-12-06T01:30:00.000Z',
            from: '2026-12-03',
            to: '2026-12-05',
            items: [
              {
                date: '2026-12-03',
                status: 'in_progress',
                path: 'journal/2026-12-03.md',
                expectedHash: contentHash,
                attempts: 1,
                createdAt: '2026-12-06T01:30:00.000Z',
                updatedAt: '2026-12-06T01:30:00.000Z',
              },
              {
                date: '2026-12-04',
                status: 'planned',
                path: 'journal/2026-12-04.md',
                attempts: 0,
                createdAt: '2026-12-06T01:30:00.000Z',
                updatedAt: '2026-12-06T01:30:00.000Z',
              },
              {
                date: '2026-12-05',
                status: 'planned',
                path: 'journal/2026-12-05.md',
                attempts: 0,
                createdAt: '2026-12-06T01:30:00.000Z',
                updatedAt: '2026-12-06T01:30:00.000Z',
              },
            ],
          })
        );

        const logger = new TestLogger();
        const result = await runDailyRecoveryCommand(
          [
            '--from',
            '2026-12-03',
            '--to',
            '2026-12-05',
            '--now',
            '2026-12-05',
            '--workspace',
            rootDir,
            '--format',
            'json',
          ],
          logger
        );

        expect(exitCodeOf(result)).toBe(0);
        const report = jsonLog(logger);
        expect(
          report.results.map((item: any) => [item.date, item.outcome])
        ).toEqual([
          ['2026-12-03', 'recovered'],
          ['2026-12-04', 'created'],
          ['2026-12-05', 'created'],
        ]);
        expect(
          fs.readFileSync(
            path.join(rootDir, 'journal', '2026-12-03.md'),
            'utf8'
          )
        ).toBe('# 2026-12-03\n');
        const plan = JSON.parse(
          fs.readFileSync(
            path.join(planDir, 'missing-daily-notes.json'),
            'utf8'
          )
        );
        expect(plan.items[0].status).toBe('recovered');
        expect(listTempFiles(rootDir)).toEqual([]);
      }
    ));

  it('requires --from and shows recovery help', async () => {
    const logger = new TestLogger();
    await expect(
      runDailyRecoveryCommand(['--workspace', '/tmp'], logger)
    ).rejects.toThrow('Missing --from');

    const helpLogger = new TestLogger();
    const code = await runDailyRecoveryCommand(['--help'], helpLogger);
    expect(exitCodeOf(code)).toBe(0);
    expect(helpLogger.logs[0]).toContain('foam daily recover');
  });
});
