import AsyncStorage from '@react-native-async-storage/async-storage';
import type { XNotice } from '@shared/index';

import { appendStudyEvent } from '../../timer/studyEventQueue';
import { startLocalSession, stopLocalSession } from '../../timer/storage';

const mockGetUid = jest.fn();
const mockGetDoc = jest.fn();
const mockGetDocs = jest.fn();
const mockDoc = jest.fn((_db: unknown, ...path: string[]) => path.join('/'));
// ロック画面(Swift)の送信待ち(10-2c。problem P-215)。既定は空(JSだけの既存テストに影響しない)
const mockGetPendingStudyEvents = jest.fn(() => [] as unknown[]);

jest.mock('../../../../modules/study-sync/src/StudySyncModule', () => ({
  __esModule: true,
  default: { getPendingStudyEvents: mockGetPendingStudyEvents },
}));
jest.mock('@/config/firebase', () => ({ getCurrentUid: mockGetUid }));
jest.mock('@react-native-firebase/app', () => ({ getApp: jest.fn(() => ({})) }));
jest.mock('@react-native-firebase/firestore', () => ({
  getFirestore: jest.fn(() => ({})),
  doc: mockDoc,
  getDoc: mockGetDoc,
  collection: jest.fn((_db: unknown, ...path: string[]) => path.join('/')),
  where: jest.fn(),
  query: jest.fn((ref: unknown) => ref),
  getDocs: mockGetDocs,
}));
jest.mock('@/features/goals/editGoalRepository', () => ({ parseEditableGoal: jest.fn() }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { fetchHomeData } = require('../homeDataRepository') as typeof import('../homeDataRepository');
const notice: XNotice = {
  schemaVersion: 1, id: 'a'.repeat(64), date: '2026-10-26',
  linkRevision: 2, kind: 'post_failed', readAt: null,
};
const goal = { type: 'exam', startDate: '2026-10-01', examDate: '2026-12-01', targetHours: 100 };
const parsedGoal = { startDate: goal.startDate, examDate: goal.examDate, targetHours: goal.targetHours };
let user: Record<string, unknown>;
let serverSessionDocs: { id: string; data: Record<string, unknown> }[];

beforeEach(() => {
  jest.clearAllMocks();
  user = { activeGoalId: 'goal' };
  serverSessionDocs = [];
  mockGetPendingStudyEvents.mockReturnValue([]);
  mockGetUid.mockReturnValue('owner');
  mockGetDoc.mockImplementation(async (ref: string) => ({
    exists: () => true,
    data: () => ref === 'users/owner' ? user : goal,
  }));
  mockGetDocs.mockImplementation(async (ref: string) => ({
    docs: ref === 'users/owner/sessions'
      ? serverSessionDocs.map(({ id, data }) => ({ id, data: () => data }))
      : [],
  }));
});

afterEach(async () => {
  await AsyncStorage.clear();
});

it.each([
  ['post_failed', 'Xへの投稿に失敗しました'],
  ['unknown_post', '投稿結果を確認できませんでした'],
  ['relink_required', 'X連携が切れています'],
] as const)('reads the current root notice and maps %s to the approved message', async (kind, message) => {
  const stored: XNotice = { ...notice, kind };
  user.xNotice = stored;
  const result = await fetchHomeData();
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') throw new Error('Expected home data');
  expect(result.data.notice).toEqual({ ...stored, message });
  expect(result.data.goal).toEqual(parsedGoal);
  expect(result.data.goalName).toEqual({ type: 'exam' });
  expect(mockGetDoc).toHaveBeenCalledTimes(2);
  expect(mockDoc).toHaveBeenCalledWith(expect.anything(), 'users', 'owner');
});

it('resolves the display name of a cert goal from the raw goal document (8-14)', async () => {
  mockGetDoc.mockImplementation(async (ref: string) => ({
    exists: () => true,
    data: () => ref === 'users/owner'
      ? user
      : { type: 'cert', certId: 'other', certOtherName: '独自の資格', startDate: goal.startDate,
        examDate: goal.examDate, targetHours: goal.targetHours },
  }));
  const result = await fetchHomeData();
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') throw new Error('Expected home data');
  expect(result.data.goalName).toEqual({ type: 'cert', name: '独自の資格' });
});

it('returns an error when the goal document has no resolvable display name (8-14)', async () => {
  mockGetDoc.mockImplementation(async (ref: string) => ({
    exists: () => true,
    data: () => ref === 'users/owner' ? user : { ...goal, type: 'unsupported' },
  }));
  await expect(fetchHomeData()).resolves.toEqual({ status: 'error' });
});

it.each([undefined, 1793055600000])('returns no notice for a missing field or an acknowledged notice (%s)', async (readAt) => {
  if (readAt !== undefined) user.xNotice = { ...notice, readAt };
  const result = await fetchHomeData();
  expect(result.status).toBe('ok');
  if (result.status !== 'ok') throw new Error('Expected home data');
  expect(result.data.notice).toBeNull();
});

it.each([null, {}, { ...notice, date: '2026-02-30' }, { ...notice, id: 'legacy' }, { ...notice, kind: 'unsupported' }])(
  'returns an error for malformed stored notice rather than silently hiding it: %s', async (value) => {
    user.xNotice = value;
    await expect(fetchHomeData()).resolves.toEqual({ status: 'error' });
  },
);

it('does not query another owner when unauthenticated', async () => {
  mockGetUid.mockReturnValue(null);
  await expect(fetchHomeData()).resolves.toEqual({ status: 'no_goal' });
  expect(mockGetDoc).not.toHaveBeenCalled();
  expect(mockGetDocs).not.toHaveBeenCalled();
});

describe('restSchedule(9-3h。先週のまとめへ渡すために goal が持つ)', () => {
  it('フィールドがなければ restSchedule は undefined、restScheduleInvalid は false', async () => {
    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.goal.restSchedule).toBeUndefined();
    expect(result.data.restScheduleInvalid).toBe(false);
  });

  it('妥当な restSchedule はそのまま goal.restSchedule に入り、ホームは壊れない', async () => {
    const restSchedule = [{ from: '2026-10-01', weekdays: [0, 6] }];
    mockGetDoc.mockImplementation(async (ref: string) => ({
      exists: () => true,
      data: () => ref === 'users/owner' ? user : { ...goal, restSchedule },
    }));
    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.goal.restSchedule).toEqual(restSchedule);
    expect(result.data.restScheduleInvalid).toBe(false);
  });

  it('形が不正な restSchedule は goal.restSchedule を undefined にし、restScheduleInvalid を true にする' +
    '(ホーム本体(status: ok)は壊さない)', async () => {
    mockGetDoc.mockImplementation(async (ref: string) => ({
      exists: () => true,
      data: () => ref === 'users/owner'
        ? user
        : { ...goal, restSchedule: [{ from: '2026-10-01', weekdays: [9] }] }, // 9 は曜日として不正
    }));
    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.goal).toEqual(parsedGoal);
    expect(result.data.goal.restSchedule).toBeUndefined();
    expect(result.data.restScheduleInvalid).toBe(true);
  });
});

describe('10-3g showMediaRelinkNotice(requirements 12, docs/design/10-3-x-post-image.md 3-2)', () => {
  it('xLinked・xMediaGrantedなし(項目なし)・relink_requiredの未読notice無しなら出す', async () => {
    user.xLinked = true;
    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.showMediaRelinkNotice).toBe(true);
  });

  it('xMediaGrantedがtrueなら出さない', async () => {
    user.xLinked = true;
    user.xMediaGranted = true;
    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.showMediaRelinkNotice).toBe(false);
  });

  it('xLinkedがtrueでなければ出さない', async () => {
    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.showMediaRelinkNotice).toBe(false);
  });

  it('未読のrelink_requiredがある間は、notice(連携切れ)だけを出しこちらは出さない(3-1の4)', async () => {
    user.xLinked = true;
    user.xNotice = { ...notice, kind: 'relink_required', readAt: null };
    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.notice?.kind).toBe('relink_required');
    expect(result.data.showMediaRelinkNotice).toBe(false);
  });

  it('relink_requiredが既読なら、こちらを出す(xLinked・xMediaGranted未許可のとき)', async () => {
    user.xLinked = true;
    user.xNotice = { ...notice, kind: 'relink_required', readAt: 1793055600000 };
    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.notice).toBeNull();
    expect(result.data.showMediaRelinkNotice).toBe(true);
  });

  it('未読でもrelink_required以外のnotice(post_failed等)なら、こちらも出す', async () => {
    user.xLinked = true;
    user.xNotice = { ...notice, kind: 'post_failed', readAt: null };
    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.notice?.kind).toBe('post_failed');
    expect(result.data.showMediaRelinkNotice).toBe(true);
  });
});

describe('端末の送信前の計測を足す(8-6f-3・problem P-214)', () => {
  const startAt = 1_700_000_000_000;
  const stopAt = startAt + 10 * 60 * 1000; // 10分

  it('停止の送信待ちが残っている間は、端末の記録でサーバーの未完了セッション(stopAt=null)を置き換える', async () => {
    serverSessionDocs = [
      { id: 'session-x', data: { goalId: 'goal', startAt, stopAt: null, checkEnabled: true, confirmations: [] } },
    ];
    await startLocalSession(startAt, 'session-x', true, 'owner');
    await stopLocalSession(stopAt, stopAt, 'owner');
    await appendStudyEvent({ sessionId: 'session-x', action: 'stop', clientTimeMs: stopAt, idempotencyKey: 'k1' }, 'owner');

    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    // サーバーの stopAt=null の項目は残さず、端末の確定した stopAt を持つ1件だけになる(二重に数えない)
    expect(result.data.sessions).toEqual([
      { id: 'session-x', goalId: 'goal', startAt, stopAt, checkEnabled: true, confirmations: [] },
    ]);
  });

  it('圏外などでまだ一度もサーバーに届いていないセッションも、送信待ちの列にあれば足す', async () => {
    // サーバーにはこの sessionId のドキュメントが存在しない(start も届いていない)
    serverSessionDocs = [];
    await startLocalSession(startAt, 'session-new', false, 'owner');
    await stopLocalSession(stopAt, stopAt, 'owner');
    await appendStudyEvent(
      { sessionId: 'session-new', action: 'stop', clientTimeMs: stopAt, idempotencyKey: 'k2' }, 'owner',
    );

    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.sessions).toEqual([
      { id: 'session-new', goalId: 'goal', startAt, stopAt, checkEnabled: false, confirmations: [] },
    ]);
  });

  it('サーバーに停止済みとして既に記録済みなら、送信待ちが無い端末の記録を二重に足さない', async () => {
    serverSessionDocs = [
      { id: 'session-x', data: { goalId: 'goal', startAt, stopAt, checkEnabled: true, confirmations: [] } },
    ];
    // 送信は完了済み(列には残っていない)。端末側の記録がまだ残っていても無視する
    await startLocalSession(startAt, 'session-x', true, 'owner');
    await stopLocalSession(stopAt, stopAt, 'owner');

    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.sessions).toEqual([
      { id: 'session-x', goalId: 'goal', startAt, stopAt, checkEnabled: true, confirmations: [] },
    ]);
  });

  it('前の目標の計測(6-3a: goal切替は送信待ちの列が空になってから行うため、送信待ちには残らない)は足さない', async () => {
    // 前の目標のときに完了・同期済みだったセッション。今の目標(goal)の一覧には出てこない
    serverSessionDocs = [];
    await startLocalSession(startAt, 'session-old-goal', true, 'owner');
    await stopLocalSession(stopAt, stopAt, 'owner');
    // 送信待ちの列には入っていない(goal切替の前提として同期済みだったはず)

    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.sessions).toEqual([]);
  });

  it('他のアカウントの端末の記録は、送信待ちに見えても足さない(uid不一致の防御)', async () => {
    serverSessionDocs = [];
    // 本人(owner)名義の送信待ちだが、端末の記録そのものは別アカウント(intruder)のもの(想定しない不整合への防御)
    await startLocalSession(startAt, 'session-y', true, 'intruder');
    await stopLocalSession(stopAt, stopAt, 'intruder');
    await appendStudyEvent(
      { sessionId: 'session-y', action: 'stop', clientTimeMs: stopAt, idempotencyKey: 'k3', uid: 'owner' },
    );

    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.sessions).toEqual([]);
  });
});

describe('ロック画面(Swift)の未送信の停止を足す(10-2b・10-2c。problem P-215)', () => {
  const startAt = 1_700_000_000_000;
  const stopAt = startAt + 10 * 60 * 1000; // 10分

  it('アプリを開かずロック画面だけで開始・停止した計測(サーバー・端末のどちらにも記録がない)は、' +
    'Swift側の送信待ちの開始・停止から組み立てて足す', async () => {
    serverSessionDocs = [];
    mockGetPendingStudyEvents.mockReturnValue([
      { sessionId: 'lock-1', goalId: 'goal', action: 'start', clientTimeMs: startAt, idempotencyKey: 'lk-start', checkEnabled: true },
      { sessionId: 'lock-1', goalId: 'goal', action: 'stop', clientTimeMs: stopAt, idempotencyKey: 'lk-stop' },
    ]);

    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.sessions).toEqual([
      { id: 'lock-1', goalId: 'goal', startAt, stopAt, checkEnabled: true, confirmations: [] },
    ]);
  });

  it('アプリ内で開始しサーバーに届いた(stopAt=null)計測を、ロック画面で止めて送信が残っている間は' +
    'stopAtだけを置き換える(JS側の送信待ちの列には入らない)', async () => {
    serverSessionDocs = [
      { id: 'lock-2', data: { goalId: 'goal', startAt, stopAt: null, checkEnabled: false, confirmations: [] } },
    ];
    mockGetPendingStudyEvents.mockReturnValue([
      { sessionId: 'lock-2', goalId: 'goal', action: 'stop', clientTimeMs: stopAt, idempotencyKey: 'lk-stop-2' },
    ]);

    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.sessions).toEqual([
      { id: 'lock-2', goalId: 'goal', startAt, stopAt, checkEnabled: false, confirmations: [] },
    ]);
  });

  it('サーバーにすでに停止済みとして記録されていれば、送信待ちが残って見えても二重に足さない' +
    '(送られた後の二重防止)', async () => {
    serverSessionDocs = [
      { id: 'lock-3', data: { goalId: 'goal', startAt, stopAt, checkEnabled: true, confirmations: [] } },
    ];
    // サーバーには届いた後だが、端末側のキュー書き戻し前の一瞬などでまだ残って見えているケースを模す
    mockGetPendingStudyEvents.mockReturnValue([
      { sessionId: 'lock-3', goalId: 'goal', action: 'stop', clientTimeMs: stopAt - 1000, idempotencyKey: 'lk-stop-3' },
    ]);

    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.sessions).toEqual([
      { id: 'lock-3', goalId: 'goal', startAt, stopAt, checkEnabled: true, confirmations: [] },
    ]);
  });

  it('同じsessionIdの「開始」操作が見つからない(想定外)場合は組み立てず、何も足さない' +
    '(データを失わない側に倒す)', async () => {
    serverSessionDocs = [];
    mockGetPendingStudyEvents.mockReturnValue([
      { sessionId: 'lock-unknown', goalId: 'goal', action: 'stop', clientTimeMs: stopAt, idempotencyKey: 'lk-stop-4' },
    ]);

    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.sessions).toEqual([]);
  });

  it('ロック画面発の「確認」操作も、組み立てる計測のconfirmationsに古い順で足す', async () => {
    serverSessionDocs = [];
    const confirmAt1 = startAt + 2 * 60 * 1000;
    const confirmAt2 = startAt + 4 * 60 * 1000;
    mockGetPendingStudyEvents.mockReturnValue([
      { sessionId: 'lock-5', goalId: 'goal', action: 'confirm', clientTimeMs: confirmAt2, idempotencyKey: 'lk-c2' },
      { sessionId: 'lock-5', goalId: 'goal', action: 'start', clientTimeMs: startAt, idempotencyKey: 'lk-start-5', checkEnabled: true },
      { sessionId: 'lock-5', goalId: 'goal', action: 'confirm', clientTimeMs: confirmAt1, idempotencyKey: 'lk-c1' },
      { sessionId: 'lock-5', goalId: 'goal', action: 'stop', clientTimeMs: stopAt, idempotencyKey: 'lk-stop-5' },
    ]);

    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.sessions).toEqual([
      { id: 'lock-5', goalId: 'goal', startAt, stopAt, checkEnabled: true, confirmations: [confirmAt1, confirmAt2] },
    ]);
  });

  it('目標を切り替えた後にSwift側へ残っていた古いgoalId宛ての開始・停止は、今の目標の積み上げに' +
    '組み立てて足さない(10-2c差し戻し。サーバー・端末のどちらにも記録がない場合)', async () => {
    serverSessionDocs = [];
    mockGetPendingStudyEvents.mockReturnValue([
      { sessionId: 'old-goal-session', goalId: 'old-goal', action: 'start', clientTimeMs: startAt, idempotencyKey: 'old-start', checkEnabled: true },
      { sessionId: 'old-goal-session', goalId: 'old-goal', action: 'stop', clientTimeMs: stopAt, idempotencyKey: 'old-stop' },
    ]);

    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.sessions).toEqual([]);
  });

  it('古いgoalId宛ての停止操作は、sessionIdが一致してもstopAt=nullの既存セッションを埋めない' +
    '(10-2c差し戻し。goalIdが違う操作を取り違えない)', async () => {
    serverSessionDocs = [
      { id: 'lock-mismatch', data: { goalId: 'goal', startAt, stopAt: null, checkEnabled: false, confirmations: [] } },
    ];
    mockGetPendingStudyEvents.mockReturnValue([
      { sessionId: 'lock-mismatch', goalId: 'old-goal', action: 'stop', clientTimeMs: stopAt, idempotencyKey: 'lk-stop-mismatch' },
    ]);

    const result = await fetchHomeData();
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('Expected home data');
    expect(result.data.sessions).toEqual([
      { id: 'lock-mismatch', goalId: 'goal', startAt, stopAt: null, checkEnabled: false, confirmations: [] },
    ]);
  });
});
