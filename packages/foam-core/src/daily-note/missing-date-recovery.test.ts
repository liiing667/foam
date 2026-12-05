import { URI } from '../model/uri';
import { formatIsoDate } from '../utils/date';
import { recoverMissingDailyDates } from './missing-date-recovery';
import type { MissingDatePlan } from './missing-date-plan';

const ROOT = URI.file('/workspace');
const NOW = new Date('2026-12-06T01:30:00.000Z');
const from = new Date(2026, 11, 3);
const to = new Date(2026, 11, 5);
const fingerprint = (content: string) => `hash:${content.length}:${content}`;

function dateUri(date: Date): URI {
  return ROOT.joinPath('journal', `${formatIsoDate(date)}.md`);
}

function createHarness(
  seed: Record<string, string> = {},
  options: { failDate?: string } = {}
) {
  const files = new Map<string, string>(Object.entries(seed));
  const writes: MissingDatePlan[] = [];
  let storedPlan: MissingDatePlan | undefined;
  const atomicWrites: string[] = [];

  const planStore = {
    async read() {
      return storedPlan
        ? (JSON.parse(JSON.stringify(storedPlan)) as MissingDatePlan)
        : undefined;
    },
    async write(plan: MissingDatePlan) {
      writes.push(JSON.parse(JSON.stringify(plan)));
      storedPlan = JSON.parse(JSON.stringify(plan));
    },
  };

  const fileGateway = {
    async exists(uri: URI) {
      return files.has(uri.path);
    },
    async readText(uri: URI) {
      return files.get(uri.path) ?? null;
    },
    async writeAtomic(uri: URI, content: string) {
      atomicWrites.push(uri.path);
      if (options.failDate && uri.path.endsWith(`${options.failDate}.md`)) {
        throw new Error('simulated disk failure');
      }
      files.set(uri.path, content);
    },
  };

  const resolver = {
    async resolveNote(date: Date) {
      const uri = dateUri(date);
      return { uri, content: `# ${formatIsoDate(date)}\n` };
    },
  };

  return {
    files,
    writes,
    atomicWrites,
    planStore,
    fileGateway,
    resolver,
    getPlan: () => storedPlan,
  };
}

describe('recoverMissingDailyDates', () => {
  it('persists the full plan first and commits all three dates atomically', async () => {
    const harness = createHarness();
    const report = await recoverMissingDailyDates({
      rootUri: ROOT,
      from,
      to,
      now: NOW,
      fingerprint,
      planStore: harness.planStore,
      files: harness.fileGateway,
      resolver: harness.resolver,
    });

    expect(harness.writes[0].items.map(item => item.date)).toEqual([
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
    ]);
    expect(
      harness.writes[0].items.every(item => item.status === 'planned')
    ).toBe(true);
    expect(harness.atomicWrites).toEqual([
      '/workspace/journal/2026-12-03.md',
      '/workspace/journal/2026-12-04.md',
      '/workspace/journal/2026-12-05.md',
    ]);
    expect(harness.files.get('/workspace/journal/2026-12-03.md')).toBe(
      '# 2026-12-03\n'
    );
    expect(report.summary).toMatchObject({
      committed: 3,
      complete: 3,
      remaining: 0,
    });
    expect(report.results.map(result => result.outcome)).toEqual([
      'created',
      'created',
      'created',
    ]);
    expect(report.plan.items.every(item => item.status === 'committed')).toBe(
      true
    );
  });

  it('records a failed item and continues with the remaining dates', async () => {
    const harness = createHarness({}, { failDate: '2026-12-04' });
    const report = await recoverMissingDailyDates({
      rootUri: ROOT,
      from,
      to,
      now: NOW,
      fingerprint,
      planStore: harness.planStore,
      files: harness.fileGateway,
      resolver: harness.resolver,
    });

    expect(harness.atomicWrites).toEqual([
      '/workspace/journal/2026-12-03.md',
      '/workspace/journal/2026-12-04.md',
      '/workspace/journal/2026-12-05.md',
    ]);
    expect(report.results.map(result => result.outcome)).toEqual([
      'created',
      'failed',
      'created',
    ]);
    expect(report.summary).toMatchObject({
      committed: 2,
      failed: 1,
      complete: 2,
      remaining: 1,
    });
    expect(report.plan.items[1]).toMatchObject({
      date: '2026-12-04',
      status: 'failed',
      attempts: 1,
      reason: 'simulated disk failure',
    });
  });

  it('preserves a date that already contains user content', async () => {
    const userNote = '# 2026-12-04\n\n- [ ] User task stays untouched\n';
    const harness = createHarness({
      '/workspace/journal/2026-12-04.md': userNote,
    });
    const report = await recoverMissingDailyDates({
      rootUri: ROOT,
      from,
      to,
      now: NOW,
      fingerprint,
      planStore: harness.planStore,
      files: harness.fileGateway,
      resolver: harness.resolver,
    });

    expect(harness.atomicWrites).toEqual([
      '/workspace/journal/2026-12-03.md',
      '/workspace/journal/2026-12-05.md',
    ]);
    expect(harness.files.get('/workspace/journal/2026-12-04.md')).toBe(
      userNote
    );
    expect(report.results.find(r => r.date === '2026-12-04')).toMatchObject({
      outcome: 'preserved',
      status: 'preserved',
      reason: 'preexisting-file',
    });
    expect(report.summary.preserved).toBe(1);
  });

  it('recovers a complete file after a simulated restart without rewriting it', async () => {
    const intendedContent = '# 2026-12-03\n';
    const plan: MissingDatePlan = {
      version: 1,
      id: 'missing-daily-notes',
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      from: '2026-12-03',
      to: '2026-12-05',
      items: [
        {
          date: '2026-12-03',
          status: 'in_progress',
          path: 'journal/2026-12-03.md',
          expectedHash: fingerprint(intendedContent),
          attempts: 1,
          createdAt: NOW.toISOString(),
          updatedAt: NOW.toISOString(),
        },
        {
          date: '2026-12-04',
          status: 'planned',
          path: 'journal/2026-12-04.md',
          attempts: 0,
          createdAt: NOW.toISOString(),
          updatedAt: NOW.toISOString(),
        },
        {
          date: '2026-12-05',
          status: 'planned',
          path: 'journal/2026-12-05.md',
          attempts: 0,
          createdAt: NOW.toISOString(),
          updatedAt: NOW.toISOString(),
        },
      ],
    };
    const harness = createHarness({
      '/workspace/journal/2026-12-03.md': intendedContent,
    });
    await harness.planStore.write(plan);
    harness.atomicWrites.length = 0;

    const report = await recoverMissingDailyDates({
      rootUri: ROOT,
      from,
      to,
      now: NOW,
      fingerprint,
      planStore: harness.planStore,
      files: harness.fileGateway,
      resolver: harness.resolver,
    });

    expect(harness.atomicWrites).toEqual([
      '/workspace/journal/2026-12-04.md',
      '/workspace/journal/2026-12-05.md',
    ]);
    expect(report.results.find(r => r.date === '2026-12-03')).toMatchObject({
      outcome: 'recovered',
      status: 'recovered',
      reason: 'complete-file-after-restart',
    });
    expect(harness.getPlan()?.items[0].status).toBe('recovered');
  });

  it('does not overwrite an unexpected file left at an in-progress target', async () => {
    const plan: MissingDatePlan = {
      version: 1,
      id: 'missing-daily-notes',
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
      from: '2026-12-03',
      to: '2026-12-03',
      items: [
        {
          date: '2026-12-03',
          status: 'in_progress',
          path: 'journal/2026-12-03.md',
          expectedHash: fingerprint('# 2026-12-03\n'),
          attempts: 1,
          createdAt: NOW.toISOString(),
          updatedAt: NOW.toISOString(),
        },
      ],
    };
    const userContent = 'User wrote this after the interrupted attempt\n';
    const harness = createHarness({
      '/workspace/journal/2026-12-03.md': userContent,
    });
    await harness.planStore.write(plan);

    const report = await recoverMissingDailyDates({
      rootUri: ROOT,
      from: new Date(2026, 11, 3),
      to: new Date(2026, 11, 3),
      now: NOW,
      fingerprint,
      planStore: harness.planStore,
      files: harness.fileGateway,
      resolver: harness.resolver,
    });

    expect(harness.atomicWrites).toEqual([]);
    expect(harness.files.get('/workspace/journal/2026-12-03.md')).toBe(
      userContent
    );
    expect(report.results[0]).toMatchObject({
      outcome: 'preserved',
      status: 'preserved',
      reason: 'unverified-existing-file',
    });
  });
});
