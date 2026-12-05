import {
  buildMissingDateCalendar,
  createMissingDatePlan,
  enumerateCalendarDates,
  mergeMissingDateRange,
  reconcileMissingDatePlan,
  summarizeMissingDatePlan,
} from './missing-date-plan';

const NOW = '2026-12-06T01:30:00.000Z';

describe('enumerateCalendarDates', () => {
  it('includes every calendar day in an inclusive three-day offline gap', () => {
    expect(enumerateCalendarDates('2026-12-03', '2026-12-05')).toEqual([
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
    ]);
  });

  it('crosses month and year boundaries without 24-hour drift', () => {
    expect(enumerateCalendarDates('2026-12-31', '2027-01-02')).toEqual([
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
    ]);
  });

  it('accepts a one-day interval and rejects reversed or impossible dates', () => {
    expect(enumerateCalendarDates('2026-12-05', '2026-12-05')).toEqual([
      '2026-12-05',
    ]);
    expect(() => enumerateCalendarDates('2026-12-06', '2026-12-05')).toThrow(
      'from must be on or before to'
    );
    expect(() => enumerateCalendarDates('2026-02-31', '2026-03-01')).toThrow(
      'Invalid calendar date'
    );
  });
});

describe('createMissingDatePlan', () => {
  it('puts the whole gap into the durable plan and marks existing files preserved', () => {
    const plan = createMissingDatePlan({
      from: '2026-12-03',
      to: '2026-12-05',
      now: NOW,
      observations: [
        {
          date: '2026-12-04',
          path: 'journal/2026-12-04.md',
          exists: true,
          hash: 'user-edit',
          size: 42,
        },
      ],
    });

    expect(plan.version).toBe(1);
    expect(plan.items.map(item => item.date)).toEqual([
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
    ]);
    expect(plan.items[0]).toMatchObject({ status: 'planned' });
    expect(plan.items[1]).toMatchObject({
      status: 'preserved',
      path: 'journal/2026-12-04.md',
      reason: 'preexisting-file',
      observedHash: 'user-edit',
    });
    expect(plan.items[2]).toMatchObject({ status: 'planned' });
    expect(summarizeMissingDatePlan(plan)).toEqual({
      planned: 2,
      in_progress: 0,
      committed: 0,
      recovered: 0,
      preserved: 1,
      failed: 0,
      complete: 0,
      remaining: 2,
    });
  });
});

describe('reconcileMissingDatePlan', () => {
  it('recovers a complete file renamed before the plan status was committed', () => {
    const plan = createMissingDatePlan({
      from: '2026-12-03',
      to: '2026-12-04',
      now: NOW,
    });
    plan.items[0] = {
      ...plan.items[0],
      status: 'in_progress',
      path: 'journal/2026-12-03.md',
      expectedHash: 'abc',
      attempts: 1,
    };

    const result = reconcileMissingDatePlan(
      plan,
      [
        {
          date: '2026-12-03',
          path: 'journal/2026-12-03.md',
          exists: true,
          hash: 'abc',
          size: 12,
        },
        { date: '2026-12-04', exists: false },
      ],
      '2026-12-06T01:31:00.000Z'
    );

    expect(result.changed).toBe(true);
    expect(result.plan.items[0].status).toBe('recovered');
    expect(result.plan.items[0].committedHash).toBe('abc');
    expect(result.transitions).toContainEqual(
      expect.objectContaining({
        date: '2026-12-03',
        from: 'in_progress',
        to: 'recovered',
        reason: 'complete-file-after-restart',
      })
    );
    expect(result.plan.items[1].status).toBe('planned');
  });

  it('never treats an unexpected existing file or edited committed file as writable', () => {
    const plan = createMissingDatePlan({
      from: '2026-12-03',
      to: '2026-12-05',
      now: NOW,
    });
    plan.items[0] = {
      ...plan.items[0],
      status: 'committed',
      committedHash: 'original',
    };
    plan.items[1] = {
      ...plan.items[1],
      status: 'in_progress',
      expectedHash: 'generated',
    };

    const result = reconcileMissingDatePlan(
      plan,
      [
        { date: '2026-12-03', exists: true, hash: 'user-changed' },
        { date: '2026-12-04', exists: true, hash: 'different' },
        { date: '2026-12-05', exists: false },
      ],
      NOW
    );

    expect(result.plan.items[0]).toMatchObject({
      status: 'preserved',
      reason: 'content-changed-after-commit',
      committedHash: 'original',
      observedHash: 'user-changed',
    });
    expect(result.plan.items[1]).toMatchObject({
      status: 'preserved',
      reason: 'unverified-existing-file',
    });
    expect(result.plan.items[2].status).toBe('planned');
    expect(summarizeMissingDatePlan(result.plan).remaining).toBe(1);
  });

  it('keeps a verified committed item unchanged on rerun', () => {
    const plan = createMissingDatePlan({
      from: '2026-12-03',
      to: '2026-12-03',
      now: NOW,
      observations: [
        { date: '2026-12-03', exists: true, hash: 'same', size: 9 },
      ],
    });
    plan.items[0] = {
      ...plan.items[0],
      status: 'committed',
      committedHash: 'same',
      committedAt: NOW,
    };

    const result = reconcileMissingDatePlan(
      plan,
      [{ date: '2026-12-03', exists: true, hash: 'same', size: 9 }],
      NOW
    );

    expect(result.changed).toBe(false);
    expect(result.plan.items[0].status).toBe('committed');
  });
});

describe('mergeMissingDateRange', () => {
  it('appends new dates while preserving recovered task state', () => {
    const plan = createMissingDatePlan({
      from: '2026-12-03',
      to: '2026-12-04',
      now: NOW,
    });
    plan.items[0].status = 'committed';

    const merged = mergeMissingDateRange(plan, {
      from: '2026-12-04',
      to: '2026-12-06',
      now: NOW,
    });

    expect(merged.from).toBe('2026-12-03');
    expect(merged.to).toBe('2026-12-06');
    expect(merged.items.map(item => item.date)).toEqual([
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ]);
    expect(merged.items[0].status).toBe('committed');
    expect(merged.items[1].status).toBe('planned');
  });
});

describe('buildMissingDateCalendar', () => {
  it('projects the gap with weekday/label and file presence', () => {
    const plan = createMissingDatePlan({
      from: '2026-12-03',
      to: '2026-12-05',
      now: NOW,
      observations: [
        { date: '2026-12-04', path: 'journal/2026-12-04.md', exists: true },
      ],
    });

    expect(buildMissingDateCalendar(plan)).toEqual([
      {
        date: '2026-12-03',
        weekday: 'Thursday',
        label: 'Dec 03, 2026',
        status: 'planned',
        exists: false,
        path: undefined,
        reason: undefined,
      },
      {
        date: '2026-12-04',
        weekday: 'Friday',
        label: 'Dec 04, 2026',
        status: 'preserved',
        exists: true,
        path: 'journal/2026-12-04.md',
        reason: 'preexisting-file',
      },
      {
        date: '2026-12-05',
        weekday: 'Saturday',
        label: 'Dec 05, 2026',
        status: 'planned',
        exists: false,
        path: undefined,
        reason: undefined,
      },
    ]);
  });
});
