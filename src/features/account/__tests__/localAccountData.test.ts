import { relinkIntentKey, RELINK_INTENT_PREFIX } from '../../xLink/relinkIntentData';
import {
  parseLocalAccountData, inspectLocalAccountData, cleanupLocalAccountData,
  purgeForeignLocalAccountData,
  type LocalAccountStore, type RawEntry,
} from '../localAccountData';
import { INITIAL_ONBOARDING_DRAFT } from '../../onboarding/types';
import { SUBSCRIPTION_CACHE_PREFIX } from '../../billing/subscriptionCache';
import { weeklySummaryNoticeKey, WEEKLY_SUMMARY_NOTICE_PREFIX } from '../../home/weeklySummaryNoticeData';

const UID = 'owner-a';
const OTHER = 'owner-b';
const SESSIONS = 'timer:sessions:v1';
const EVENTS = 'timer:studyEventQueue:v1';
const DRAFT = 'onboarding:draft:v1';
const NOTICE = 'timer:autoStopNotice:v1';
const META = 'deviceToken:meta:v1';
const START_TOO_OLD = 'timer:startTooOldNotice:v1';
const REPLACEMENT = 'onboarding:replacement:v1:';
const session = (uid = UID, stopAt: number | null = 200) => ({
  uid, sessionId: 's', startAt: 100, stopAt, checkEnabled: true, confirmations: [],
});
const event = (uid = UID) => ({
  uid, sessionId: 's', action: 'start', clientTimeMs: 100, idempotencyKey: 'e', checkEnabled: true,
});
const envelope = (uid: string, value: unknown) => ({ version: 2, uid, value });
const replacement = (uid = UID) => ({ uid, expectedGoalId: 'g', draft: INITIAL_ONBOARDING_DRAFT });
const entry = (key: string, value: unknown): RawEntry => [key, JSON.stringify(value)];
function harness(entries: readonly RawEntry[] = []) {
  const data = new Map(entries.filter((pair): pair is readonly [string, string] => pair[1] !== null));
  const store: jest.Mocked<LocalAccountStore> = {
    getAllKeys: jest.fn(async () => [...data.keys()]),
    getItem: jest.fn(async (key) => data.get(key) ?? null),
    setItem: jest.fn(async (key, raw) => { data.set(key, raw); }),
    removeItem: jest.fn(async (key) => { data.delete(key); }),
  };
  const guard = jest.fn(async () => {});
  return { data, store, guard };
}

it('recognizes only missing values and empty arrays as empty', () => {
  expect(parseLocalAccountData(UID, [[DRAFT, null], entry(SESSIONS, []), entry(EVENTS, [])]))
    .toEqual({ ownership: 'known', measuring: false, pendingRecords: false, unknownKeys: [] });
});
it.each(['', ' ', '{', 'null', '{}', 'false', '0', '""', '[null]'])(
  'does not treat corrupt session raw %j as empty', (raw) => {
    expect(parseLocalAccountData(UID, [[SESSIONS, raw]])).toMatchObject({
      ownership: 'unknown', unknownKeys: [SESSIONS],
    });
  },
);
it.each([SESSIONS, EVENTS, DRAFT, NOTICE, META, START_TOO_OLD, REPLACEMENT + UID])(
  'rejects malformed data at %s', (key) => {
    expect(parseLocalAccountData(UID, [entry(key, {})]).ownership).toBe('unknown');
  },
);
it('ignores legacy (UID-less) sessions, events, drafts and notices without blocking cleanup (problem P-179・P-194)', async () => {
  // 計測中(stopAt: null)でも legacy は measuring に数えない(ログアウト・削除を妨げない)
  const { uid: _sessionUid, ...legacySession } = session(UID, null);
  const { uid: _eventUid, ...legacyEvent } = event();
  const values = [entry(SESSIONS, [legacySession]), entry(EVENTS, [legacyEvent]),
    entry(DRAFT, INITIAL_ONBOARDING_DRAFT), entry(NOTICE, { stoppedAt: 200 })];
  expect(parseLocalAccountData(UID, values)).toEqual({
    ownership: 'known', measuring: false, pendingRecords: false, unknownKeys: [],
  });
  const h = harness(values);
  await cleanupLocalAccountData(UID, h.store, h.guard);
  // legacy は cleanupLocalAccountData では消さない(消去は purgeForeignLocalAccountData の役目)
  expect([...h.data]).toEqual(values);
});
it('cleans owned data even when legacy records are present, leaving legacy untouched', async () => {
  const { uid: _sessionUid, ...legacySession } = session();
  const h = harness([
    entry(SESSIONS, [session(), legacySession]),
    entry(META, { uid: UID, expiresAt: 500 }),
    entry(DRAFT, INITIAL_ONBOARDING_DRAFT),
  ]);
  await cleanupLocalAccountData(UID, h.store, h.guard);
  expect(JSON.parse(h.data.get(SESSIONS)!)).toEqual([legacySession]);
  expect([...h.data.keys()].sort()).toEqual([SESSIONS, DRAFT].sort());
});
it('detects active sessions of any UID, but pending events only for the target', () => {
  expect(parseLocalAccountData(UID, [entry(SESSIONS, [session(OTHER, null)]), entry(EVENTS, [event(OTHER)])]))
    .toMatchObject({ ownership: 'known', measuring: true, pendingRecords: false });
  expect(parseLocalAccountData(UID, [entry(EVENTS, [event()])]).pendingRecords).toBe(true);
});
it.each([
  { ...session(), uid: '' }, { ...session(), uid: 1 },
  { ...session(), checkEnabled: undefined }, { ...session(), confirmations: [null] },
  { ...session(), stopAt: 'bad' }, { ...session(), sessionId: '' },
])('rejects invalid session without sanitizing: %j', (value) => {
  expect(parseLocalAccountData(UID, [entry(SESSIONS, [session(OTHER), value])]).ownership).toBe('unknown');
});
it.each([
  { ...event(), checkEnabled: undefined },
  { ...event(), action: 'bad' }, { ...event(), clientTimeMs: null },
])('rejects invalid event: %j', (value) => {
  expect(parseLocalAccountData(UID, [entry(EVENTS, [value])]).ownership).toBe('unknown');
});
it.each(['stop', 'confirm'])('accepts %s events without start-only checkEnabled', (action) => {
  const { checkEnabled: _check, ...value } = event();
  expect(parseLocalAccountData(UID, [entry(EVENTS, [{ ...value, action }])]).ownership).toBe('known');
});
it.each([
  [DRAFT, { version: 3, uid: UID, value: INITIAL_ONBOARDING_DRAFT }],
  [DRAFT, envelope(UID, { ...INITIAL_ONBOARDING_DRAFT, subjectCount: '3' })],
  [NOTICE, envelope(UID, { stoppedAt: null })],
  [NOTICE, envelope(UID, { stoppedAt: 200, reason: 'other' })],
  [META, { uid: UID, expiresAt: null }],
  [REPLACEMENT + UID, replacement(OTHER)],
  [REPLACEMENT + UID, { ...replacement(), oldSessionIds: [null] }],
  [REPLACEMENT + UID, { ...replacement(), draft: {} }],
  [REPLACEMENT + '%ZZ', replacement()],
] as const)('rejects invalid single value at %s', (key, value) => {
  expect(parseLocalAccountData(UID, [entry(key, value)]).ownership).toBe('unknown');
});
it('accepts the autoStopNotice reason field (10-1c. requirements 12): legacy and v2 envelope, time_limit', () => {
  // legacy(UID 無し。値はそのままでは「誰のものでもない」として known 扱い)
  expect(parseLocalAccountData(UID, [entry(NOTICE, { stoppedAt: 200, reason: 'time_limit' })]))
    .toMatchObject({ ownership: 'known' });
  // v2 envelope で reason: 'time_limit' を持つ本人の notice は known かつ cleanup 対象になる
  const h = harness([entry(NOTICE, envelope(UID, { stoppedAt: 200, reason: 'time_limit' }))]);
  expect(parseLocalAccountData(UID, [entry(NOTICE, envelope(UID, { stoppedAt: 200, reason: 'time_limit' }))]))
    .toMatchObject({ ownership: 'known' });
  return cleanupLocalAccountData(UID, h.store, h.guard).then(() => {
    expect([...h.data.keys()]).toEqual([]);
  });
});
it('rejects a legacy autoStopNotice with an invalid reason (not check_timeout/time_limit)', () => {
  expect(parseLocalAccountData(UID, [entry(NOTICE, { stoppedAt: 200, reason: 'other' })]).ownership)
    .toBe('unknown');
});
it('ignores permission history, checkpoint and unrelated keys even with malformed raw', async () => {
  const entries: RawEntry[] = [
    ['timer:notificationPermissionRequested:v1', 'true'],
    ['account:checkpoint:v1', '{'], ['unrelated', '{'],
  ];
  const h = harness(entries);
  await cleanupLocalAccountData(UID, h.store, h.guard);
  expect([...h.data]).toEqual(entries);
  expect(h.store.getItem).not.toHaveBeenCalled();
});
it('cleans only owned values and retains other UID records and extra fields', async () => {
  const otherSession = { ...session(OTHER), extra: { preserved: true } };
  const otherEvent = { ...event(OTHER), extra: 'keep' };
  const h = harness([
    entry(SESSIONS, [session(), otherSession]), entry(EVENTS, [event(), otherEvent]),
    entry(DRAFT, envelope(UID, INITIAL_ONBOARDING_DRAFT)),
    entry(NOTICE, envelope(OTHER, { stoppedAt: 200 })),
    entry(META, { uid: UID, expiresAt: 500 }),
    entry(REPLACEMENT + UID, replacement()), entry(REPLACEMENT + OTHER, replacement(OTHER)),
  ]);
  expect(await inspectLocalAccountData(UID, h.store, h.guard)).toMatchObject({ ownership: 'known', pendingRecords: true });
  await cleanupLocalAccountData(UID, h.store, h.guard);
  expect(JSON.parse(h.data.get(SESSIONS)!)).toEqual([otherSession]);
  expect(JSON.parse(h.data.get(EVENTS)!)).toEqual([otherEvent]);
  expect([...h.data.keys()].sort()).toEqual([SESSIONS, EVENTS, NOTICE, REPLACEMENT + OTHER].sort());
  const before = [...h.data];
  await cleanupLocalAccountData(UID, h.store, h.guard);
  expect([...h.data]).toEqual(before);
});
it('removes owned notice and fully owned arrays, keeps other metadata and draft', async () => {
  const h = harness([entry(SESSIONS, [session()]), entry(EVENTS, [event()]),
    entry(NOTICE, envelope(UID, { stoppedAt: 200 })),
    entry(META, { uid: OTHER, expiresAt: 500 }), entry(DRAFT, envelope(OTHER, INITIAL_ONBOARDING_DRAFT))]);
  await cleanupLocalAccountData(UID, h.store, h.guard);
  expect([...h.data.keys()].sort()).toEqual([META, DRAFT].sort());
});
it('preflights all data before any write when an unknown record exists', async () => {
  const h = harness([entry(META, { uid: UID, expiresAt: 500 }), [DRAFT, '{']]);
  const before = [...h.data];
  await expect(cleanupLocalAccountData(UID, h.store, h.guard)).rejects.toThrow('local-account-data-unknown');
  expect([...h.data]).toEqual(before);
  expect(h.store.removeItem).not.toHaveBeenCalled();
  expect(h.store.setItem).not.toHaveBeenCalled();
});
it('rejects cleanup while any UID is measuring', async () => {
  const h = harness([entry(SESSIONS, [session(OTHER, null)]), entry(META, { uid: UID, expiresAt: 500 })]);
  await expect(cleanupLocalAccountData(UID, h.store, h.guard)).rejects.toThrow('local-account-data-measuring');
  expect(h.store.removeItem).not.toHaveBeenCalled();
});
it('re-reads data rather than trusting earlier inspection', async () => {
  const h = harness();
  await inspectLocalAccountData(UID, h.store, h.guard);
  h.data.set(DRAFT, '{');
  await expect(cleanupLocalAccountData(UID, h.store, h.guard)).rejects.toThrow('local-account-data-unknown');
});
it.each(['getAllKeys', 'getItem', 'setItem', 'removeItem'] as const)('propagates %s failure and permits retry', async (port) => {
  const h = harness([entry(SESSIONS, [session(), session(OTHER)]), entry(META, { uid: UID, expiresAt: 500 })]);
  h.store[port].mockRejectedValueOnce(new Error('storage-failed'));
  await expect(cleanupLocalAccountData(UID, h.store, h.guard)).rejects.toThrow('storage-failed');
  await cleanupLocalAccountData(UID, h.store, h.guard);
  expect([...h.data]).toEqual([entry(SESSIONS, [session(OTHER)])]);
});
it('resumes after a partial cleanup without losing another UID', async () => {
  const h = harness([entry(SESSIONS, [session()]), entry(META, { uid: UID, expiresAt: 500 }),
    entry(REPLACEMENT + OTHER, replacement(OTHER))]);
  h.store.removeItem.mockImplementationOnce(async (key) => { h.data.delete(key); });
  h.store.removeItem.mockRejectedValueOnce(new Error('second-write-failed'));
  await expect(cleanupLocalAccountData(UID, h.store, h.guard)).rejects.toThrow('second-write-failed');
  expect(h.data.has(SESSIONS)).toBe(false);
  await cleanupLocalAccountData(UID, h.store, h.guard);
  expect([...h.data]).toEqual([entry(REPLACEMENT + OTHER, replacement(OTHER))]);
});
it.each([1, 2, 3, 4, 5, 6])('guard rejection at boundary %s prevents a delete', async (boundary) => {
  const h = harness([entry(META, { uid: UID, expiresAt: 500 })]);
  h.guard.mockImplementation(async () => {
    if (h.guard.mock.calls.length === boundary) throw new Error('guard-failed');
  });
  await expect(cleanupLocalAccountData(UID, h.store, h.guard)).rejects.toThrow('guard-failed');
  expect(h.store.removeItem).not.toHaveBeenCalled();
});
it('checks guard after a write and permits explicit retry after rejection', async () => {
  const h = harness([entry(META, { uid: UID, expiresAt: 500 })]);
  h.store.removeItem.mockImplementationOnce(async (key) => {
    h.data.delete(key);
    h.guard.mockRejectedValueOnce(new Error('guard-after-write'));
  });
  await expect(cleanupLocalAccountData(UID, h.store, h.guard)).rejects.toThrow('guard-after-write');
  await cleanupLocalAccountData(UID, h.store, h.guard);
  expect(h.data.size).toBe(0);
});
it.each(['', ' '])('rejects empty target UID %j before accessing storage', async (uid) => {
  const h = harness();
  expect(() => parseLocalAccountData(uid, [])).toThrow('local-account-invalid-uid');
  await expect(cleanupLocalAccountData(uid, h.store, h.guard)).rejects.toThrow('local-account-invalid-uid');
  expect(h.store.getAllKeys).not.toHaveBeenCalled();
});

it('accepts owned drafts with incomplete or invalid business inputs without normalizing', async () => {
  const draft = { ...INITIAL_ONBOARDING_DRAFT, university: '', targetDeviationText: 'invalid',
    currentDeviationText: '-1', subjectCount: -2.5, targetHoursText: '0.',
    examDate: '2026-02-30', minDailyMinutes: -1, goalDailyMinutes: 0 };
  const h = harness([entry(DRAFT, envelope(UID, draft)),
    entry(REPLACEMENT + UID, { ...replacement(), draft })]);
  expect(await inspectLocalAccountData(UID, h.store, h.guard)).toMatchObject({ ownership: 'known' });
  await cleanupLocalAccountData(UID, h.store, h.guard);
  expect(h.data.size).toBe(0);
});

const subscriptionCacheKey = (uid: string) => SUBSCRIPTION_CACHE_PREFIX + encodeURIComponent(uid);
const subscriptionCache = (uid = UID) => ({
  version: 1, uid, registered: true, xLinked: true,
  subscription: { status: 'active', expiresAt: 500 },
});

it('removes only the target UID subscription cache, including encoded UID keys', async () => {
  const uid = 'owner/a:% 日本';
  for (const subscription of [
    null,
    { status: 'active', expiresAt: 500 },
    { status: 'expired', expiresAt: 100 },
  ]) {
    const key = subscriptionCacheKey(uid);
    const h = harness([entry(key, { ...subscriptionCache(uid), subscription })]);
    expect(await inspectLocalAccountData(uid, h.store, h.guard)).toEqual({
      ownership: 'known', measuring: false, pendingRecords: false, unknownKeys: [],
    });
    await cleanupLocalAccountData(uid, h.store, h.guard);
    expect(h.store.removeItem).toHaveBeenCalledWith(key);
    expect(h.data.size).toBe(0);
    expect(h.store.setItem).not.toHaveBeenCalled();
  }
});

it('preserves a valid other UID subscription cache byte-for-byte', async () => {
  const otherKey = subscriptionCacheKey(OTHER);
  const otherRaw = JSON.stringify({
    ...subscriptionCache(OTHER), registered: false, xLinked: false, subscription: null,
  }, null, 2);
  const h = harness([
    entry(subscriptionCacheKey(UID), subscriptionCache()),
    [otherKey, otherRaw],
  ]);
  await cleanupLocalAccountData(UID, h.store, h.guard);
  expect([...h.data]).toEqual([[otherKey, otherRaw]]);
  expect(h.store.removeItem).toHaveBeenCalledTimes(1);
  expect(h.store.removeItem).toHaveBeenCalledWith(subscriptionCacheKey(UID));
  expect(h.store.setItem).not.toHaveBeenCalled();
});

it('blocks all cleanup for malformed or mismatched subscription cache UID keys', async () => {
  const invalidEntries: RawEntry[] = [
    entry(SUBSCRIPTION_CACHE_PREFIX, subscriptionCache()),
    entry(SUBSCRIPTION_CACHE_PREFIX + '%ZZ', subscriptionCache()),
    entry(subscriptionCacheKey(OTHER), subscriptionCache()),
    entry(subscriptionCacheKey(UID), subscriptionCache(OTHER)),
  ];
  for (const invalidEntry of invalidEntries) {
    const h = harness([entry(META, { uid: UID, expiresAt: 500 }), invalidEntry]);
    const before = [...h.data];
    expect(await inspectLocalAccountData(UID, h.store, h.guard)).toMatchObject({
      ownership: 'unknown', unknownKeys: [invalidEntry[0]],
    });
    await expect(cleanupLocalAccountData(UID, h.store, h.guard))
      .rejects.toThrow('local-account-data-unknown');
    expect([...h.data]).toEqual(before);
    expect(h.store.removeItem).not.toHaveBeenCalled();
    expect(h.store.setItem).not.toHaveBeenCalled();
  }
});

it('never infers ownership from a subscription cache key after invalid data', async () => {
  const { uid: _uid, ...ownerless } = subscriptionCache();
  const invalidValues: unknown[] = [
    null,
    {},
    ownerless,
    { ...subscriptionCache(), uid: '' },
    { ...subscriptionCache(), uid: ' ' },
    { ...subscriptionCache(), version: 2 },
    { ...subscriptionCache(), registered: 'true' },
    { ...subscriptionCache(), xLinked: null },
    { ...subscriptionCache(), subscription: undefined },
    { ...subscriptionCache(), subscription: {} },
    { ...subscriptionCache(), subscription: { status: 'unknown', expiresAt: 500 } },
    { ...subscriptionCache(), subscription: { status: 'active', expiresAt: null } },
    { ...subscriptionCache(), subscription: { status: 'active', expiresAt: '500' } },
  ];
  const invalidRaws = ['{', ...invalidValues.map((value) => JSON.stringify(value))];
  for (const uid of [UID, OTHER]) {
    const key = subscriptionCacheKey(uid);
    for (const raw of invalidRaws) {
      const h = harness([entry(META, { uid: UID, expiresAt: 500 }), [key, raw]]);
      const before = [...h.data];
      expect(parseLocalAccountData(UID, [[key, raw]])).toMatchObject({
        ownership: 'unknown', unknownKeys: [key],
      });
      await expect(cleanupLocalAccountData(UID, h.store, h.guard))
        .rejects.toThrow('local-account-data-unknown');
      expect([...h.data]).toEqual(before);
      expect(h.store.removeItem).not.toHaveBeenCalled();
      expect(h.store.setItem).not.toHaveBeenCalled();
    }
  }
});

it('reads subscription cache entries during inspection without reading unrelated keys', async () => {
  const targetKey = subscriptionCacheKey(UID);
  const otherKey = subscriptionCacheKey(OTHER);
  const h = harness([
    entry(targetKey, subscriptionCache()),
    entry(otherKey, subscriptionCache(OTHER)),
    ['unrelated', '{'],
  ]);
  expect(await inspectLocalAccountData(UID, h.store, h.guard)).toEqual({
    ownership: 'known', measuring: false, pendingRecords: false, unknownKeys: [],
  });
  expect(h.store.getItem.mock.calls).toEqual([[targetKey], [otherKey]]);
  expect(h.store.removeItem).not.toHaveBeenCalled();
  expect(h.store.setItem).not.toHaveBeenCalled();
});

it('removes only the own relink intent and preserves the foreign raw bytes', async () => {
  const uid = 'owner/a:% 日本';
  const ownKey = relinkIntentKey(uid);
  const foreignKey = relinkIntentKey(OTHER);
  const foreignRaw = JSON.stringify({ version: 1, uid: OTHER }, null, 2);
  const h = harness([
    entry(ownKey, { version: 1, uid }),
    [foreignKey, foreignRaw],
    ['unrelated', '{'],
  ]);
  expect(await inspectLocalAccountData(uid, h.store, h.guard)).toEqual({
    ownership: 'known', measuring: false, pendingRecords: false, unknownKeys: [],
  });
  expect(h.store.getItem.mock.calls).toEqual([[ownKey], [foreignKey]]);
  await cleanupLocalAccountData(uid, h.store, h.guard);
  expect([...h.data]).toEqual([[foreignKey, foreignRaw], ['unrelated', '{']]);
  expect(h.store.removeItem.mock.calls).toEqual([[ownKey]]);
  expect(h.store.setItem).not.toHaveBeenCalled();
  await cleanupLocalAccountData(uid, h.store, h.guard);
  expect(h.store.removeItem).toHaveBeenCalledTimes(1);
});

it('treats only absent relink intent as absent', async () => {
  const key = relinkIntentKey(UID);
  expect(parseLocalAccountData(UID, [[key, null]]).ownership).toBe('known');
  const h = harness([[key, null]]);
  await cleanupLocalAccountData(UID, h.store, h.guard);
  expect(h.store.removeItem).not.toHaveBeenCalled();
});

it('blocks all cleanup for unknown relink payloads for either UID', async () => {
  for (const owner of [UID, OTHER]) {
    const key = relinkIntentKey(owner);
    for (const raw of [
      '', '{', 'null', '[]', '{}',
      JSON.stringify({ version: 1 }),
      JSON.stringify({ version: 1, uid: '' }),
      JSON.stringify({ version: 1, uid: ' ' }),
      JSON.stringify({ version: 2, uid: owner }),
      JSON.stringify({ version: 1, uid: owner, token: 'forbidden' }),
      JSON.stringify({ version: 1, uid: owner, profile: null }),
      JSON.stringify({ version: 1, uid: owner, url: null }),
    ]) {
      const h = harness([entry(META, { uid: UID, expiresAt: 500 }), [key, raw]]);
      const before = [...h.data];
      expect(await inspectLocalAccountData(UID, h.store, h.guard)).toMatchObject({
        ownership: 'unknown', unknownKeys: [key],
      });
      await expect(cleanupLocalAccountData(UID, h.store, h.guard))
        .rejects.toThrow('local-account-data-unknown');
      expect([...h.data]).toEqual(before);
      expect(h.store.removeItem).not.toHaveBeenCalled();
      expect(h.store.setItem).not.toHaveBeenCalled();
    }
  }
});

it('blocks cleanup for mismatched or noncanonical relink keys', async () => {
  for (const [key, owner] of [
    [relinkIntentKey(UID), OTHER],
    [relinkIntentKey(OTHER), UID],
    [RELINK_INTENT_PREFIX, UID],
    [RELINK_INTENT_PREFIX + '%ZZ', UID],
    [RELINK_INTENT_PREFIX + 'owner%2Da', UID],
  ]) {
    const h = harness([
      entry(META, { uid: UID, expiresAt: 500 }),
      entry(key, { version: 1, uid: owner }),
    ]);
    const before = [...h.data];
    await expect(cleanupLocalAccountData(UID, h.store, h.guard))
      .rejects.toThrow('local-account-data-unknown');
    expect([...h.data]).toEqual(before);
    expect(h.store.removeItem).not.toHaveBeenCalled();
    expect(h.store.setItem).not.toHaveBeenCalled();
  }
});

it('propagates relink cleanup read and delete failures without changing foreign data', async () => {
  for (const port of ['getItem', 'removeItem'] as const) {
    const foreignKey = relinkIntentKey(OTHER);
    const foreignRaw = JSON.stringify({ version: 1, uid: OTHER }, null, 2);
    const h = harness([
      entry(relinkIntentKey(UID), { version: 1, uid: UID }),
      [foreignKey, foreignRaw],
    ]);
    h.store[port].mockRejectedValueOnce(new Error('relink-storage-failed'));
    await expect(cleanupLocalAccountData(UID, h.store, h.guard))
      .rejects.toThrow('relink-storage-failed');
    expect(h.data.get(foreignKey)).toBe(foreignRaw);
    await cleanupLocalAccountData(UID, h.store, h.guard);
    expect([...h.data]).toEqual([[foreignKey, foreignRaw]]);
  }
});

const weeklySummaryNotice = (uid = UID, lastShownWeekStart = '2026-12-14') =>
  ({ version: 1, uid, lastShownWeekStart });

describe('weekly summary notice cleanup (9-2b)', () => {
  it('removes only the target UID weekly summary notice, including encoded UID keys', async () => {
    const uid = 'owner/a:% 日本';
    const key = weeklySummaryNoticeKey(uid);
    const h = harness([entry(key, weeklySummaryNotice(uid))]);
    expect(await inspectLocalAccountData(uid, h.store, h.guard)).toEqual({
      ownership: 'known', measuring: false, pendingRecords: false, unknownKeys: [],
    });
    await cleanupLocalAccountData(uid, h.store, h.guard);
    expect(h.store.removeItem).toHaveBeenCalledWith(key);
    expect(h.data.size).toBe(0);
  });

  it('preserves a valid other UID weekly summary notice byte-for-byte', async () => {
    const otherKey = weeklySummaryNoticeKey(OTHER);
    const otherRaw = JSON.stringify(weeklySummaryNotice(OTHER, '2026-12-21'), null, 2);
    const h = harness([
      entry(weeklySummaryNoticeKey(UID), weeklySummaryNotice()),
      [otherKey, otherRaw],
    ]);
    await cleanupLocalAccountData(UID, h.store, h.guard);
    expect([...h.data]).toEqual([[otherKey, otherRaw]]);
    expect(h.store.setItem).not.toHaveBeenCalled();
  });

  it.each([
    WEEKLY_SUMMARY_NOTICE_PREFIX,
    WEEKLY_SUMMARY_NOTICE_PREFIX + '%ZZ',
    weeklySummaryNoticeKey(OTHER),
  ])('blocks all cleanup for malformed or mismatched weekly summary notice keys: %s', async (key) => {
    const h = harness([entry(META, { uid: UID, expiresAt: 500 }), entry(key, weeklySummaryNotice())]);
    const before = [...h.data];
    expect(await inspectLocalAccountData(UID, h.store, h.guard)).toMatchObject({
      ownership: 'unknown', unknownKeys: [key],
    });
    await expect(cleanupLocalAccountData(UID, h.store, h.guard)).rejects.toThrow('local-account-data-unknown');
    expect([...h.data]).toEqual(before);
    expect(h.store.removeItem).not.toHaveBeenCalled();
  });

  it.each([
    {},
    { version: 2, uid: UID, lastShownWeekStart: '2026-12-14' },
    { version: 1, uid: UID, lastShownWeekStart: '2026-02-30' },
    { version: 1, uid: '', lastShownWeekStart: '2026-12-14' },
  ])('rejects invalid weekly summary notice value: %j', async (value) => {
    const key = weeklySummaryNoticeKey(UID);
    const h = harness([entry(META, { uid: UID, expiresAt: 500 }), entry(key, value)]);
    expect(await inspectLocalAccountData(UID, h.store, h.guard)).toMatchObject({
      ownership: 'unknown', unknownKeys: [key],
    });
  });

  it('purgeForeignLocalAccountData removes other-UID notices and keeps the logged-in UID\'s own', async () => {
    const h = harness([
      entry(weeklySummaryNoticeKey(UID), weeklySummaryNotice()),
      entry(weeklySummaryNoticeKey(OTHER), weeklySummaryNotice(OTHER)),
    ]);
    await purgeForeignLocalAccountData(UID, h.store, h.guard);
    expect([...h.data.keys()]).toEqual([weeklySummaryNoticeKey(UID)]);
  });
});

describe('purgeForeignLocalAccountData (3-7. problem P-179・P-194)', () => {
  it('removes other-UID and legacy records, including measuring/pending ones, before use', async () => {
    // 本人(UID)の計測中(stopAt: null)は purge の対象ではないことも併せて確かめる
    const { uid: _sessionUid, ...legacyActiveSession } = session(UID, null);
    const { uid: _eventUid, ...legacyEvent } = event();
    const h = harness([
      entry(SESSIONS, [session(UID, null), session(OTHER, null), legacyActiveSession]),
      entry(EVENTS, [event(), event(OTHER), legacyEvent]),
      entry(NOTICE, envelope(OTHER, { stoppedAt: 200 })),
      entry(META, { uid: OTHER, expiresAt: 500 }),
      entry(START_TOO_OLD, { uid: OTHER }),
      entry(REPLACEMENT + OTHER, replacement(OTHER)),
      entry(subscriptionCacheKey(OTHER), subscriptionCache(OTHER)),
      [relinkIntentKey(OTHER), JSON.stringify({ version: 1, uid: OTHER })],
    ]);
    await purgeForeignLocalAccountData(UID, h.store, h.guard);
    expect(JSON.parse(h.data.get(SESSIONS)!)).toEqual([session(UID, null)]);
    expect(JSON.parse(h.data.get(EVENTS)!)).toEqual([event()]);
    expect([...h.data.keys()]).toEqual([SESSIONS, EVENTS]);
  });

  it('keeps the logged-in UID\'s own records and pending records untouched', async () => {
    const h = harness([
      entry(SESSIONS, [session()]),
      entry(EVENTS, [event()]),
      entry(NOTICE, envelope(UID, { stoppedAt: 200 })),
      entry(META, { uid: UID, expiresAt: 500 }),
      entry(START_TOO_OLD, { uid: UID }),
      entry(REPLACEMENT + UID, replacement()),
      entry(subscriptionCacheKey(UID), subscriptionCache()),
      [relinkIntentKey(UID), JSON.stringify({ version: 1, uid: UID })],
    ]);
    const before = [...h.data];
    await purgeForeignLocalAccountData(UID, h.store, h.guard);
    expect([...h.data]).toEqual(before);
    expect(h.store.removeItem).not.toHaveBeenCalled();
    expect(h.store.setItem).not.toHaveBeenCalled();
  });

  it('removes malformed/unparseable managed records instead of blocking', async () => {
    const h = harness([
      [META, '{'],
      entry(SESSIONS, [{}]),
      entry(EVENTS, [{ uid: OTHER }]),
    ]);
    await purgeForeignLocalAccountData(UID, h.store, h.guard);
    expect(h.data.size).toBe(0);
  });

  it('never deletes the onboarding draft (no-UID input left to the retry contract)', async () => {
    const h = harness([entry(DRAFT, INITIAL_ONBOARDING_DRAFT)]);
    await purgeForeignLocalAccountData(UID, h.store, h.guard);
    expect(h.data.get(DRAFT)).toBe(JSON.stringify(INITIAL_ONBOARDING_DRAFT));
    expect(h.store.getItem).not.toHaveBeenCalled();
  });

  it('ignores unrelated and unmanaged keys', async () => {
    const h = harness([
      ['timer:notificationPermissionRequested:v1', 'true'],
      ['account:checkpoint:v1', '{'], ['unrelated', '{'],
    ]);
    await purgeForeignLocalAccountData(UID, h.store, h.guard);
    expect([...h.data]).toEqual([
      ['timer:notificationPermissionRequested:v1', 'true'],
      ['account:checkpoint:v1', '{'], ['unrelated', '{'],
    ]);
    expect(h.store.getItem).not.toHaveBeenCalled();
  });

  it('is a no-op when storage is empty', async () => {
    const h = harness();
    await purgeForeignLocalAccountData(UID, h.store, h.guard);
    expect(h.store.removeItem).not.toHaveBeenCalled();
    expect(h.store.setItem).not.toHaveBeenCalled();
  });

  it('checks the guard before/after each storage access and propagates its rejection', async () => {
    const h = harness([entry(META, { uid: OTHER, expiresAt: 500 })]);
    h.guard.mockImplementation(async () => {
      if (h.guard.mock.calls.length === 3) throw new Error('guard-failed');
    });
    await expect(purgeForeignLocalAccountData(UID, h.store, h.guard)).rejects.toThrow('guard-failed');
    expect(h.store.removeItem).not.toHaveBeenCalled();
  });

  it.each(['', ' '])('rejects empty target UID %j before accessing storage', async (uid) => {
    const h = harness();
    await expect(purgeForeignLocalAccountData(uid, h.store, h.guard)).rejects.toThrow('local-account-invalid-uid');
    expect(h.store.getAllKeys).not.toHaveBeenCalled();
  });
});
