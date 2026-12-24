/**
 * pendingStudyOperations(10-2b。横断ヘルパー)のユニットテスト。
 * JS 側は実物の studyEventQueue.ts(AsyncStorage)を使い、Swift 側(StudySyncModule)だけ
 * モックにする(lockscreenSync.test.ts と同じ理由で require で読み込む)
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

const mockGetPendingStudyEvents = jest.fn();

jest.mock('../../../../modules/study-sync/src/StudySyncModule', () => ({
  __esModule: true,
  default: {
    getPendingStudyEvents: mockGetPendingStudyEvents,
  },
}));

const { loadPendingStudyOperations } =
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@/features/timer/pendingStudyOperations') as
    typeof import('@/features/timer/pendingStudyOperations');
const { appendStudyEvent } =
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@/features/timer/studyEventQueue') as typeof import('@/features/timer/studyEventQueue');

const UID = 'uid-1';

describe('pendingStudyOperations(10-2b)', () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    mockGetPendingStudyEvents.mockReset();
    mockGetPendingStudyEvents.mockReturnValue([]);
  });

  it('JSだけに未送信があれば、それだけを古い順で返す', async () => {
    await appendStudyEvent(
      { sessionId: 's1', action: 'stop', clientTimeMs: 2000, idempotencyKey: 'key-b' }, UID,
    );
    await appendStudyEvent(
      { sessionId: 's2', action: 'start', clientTimeMs: 1000, idempotencyKey: 'key-a', checkEnabled: true },
      UID,
    );

    const result = await loadPendingStudyOperations(UID);

    expect(result).toEqual([
      { source: 'app', sessionId: 's2', action: 'start', clientTimeMs: 1000, idempotencyKey: 'key-a', checkEnabled: true },
      { source: 'app', sessionId: 's1', action: 'stop', clientTimeMs: 2000, idempotencyKey: 'key-b' },
    ]);
    expect(mockGetPendingStudyEvents).toHaveBeenCalledWith(UID);
  });

  it('Swiftだけに未送信があれば、それだけを返す', async () => {
    mockGetPendingStudyEvents.mockReturnValue([
      { sessionId: 'lock-1', goalId: 'goal-1', action: 'stop', clientTimeMs: 3000, idempotencyKey: 'key-c' },
    ]);

    const result = await loadPendingStudyOperations(UID);

    expect(result).toEqual([
      { source: 'lockscreen', sessionId: 'lock-1', goalId: 'goal-1', action: 'stop', clientTimeMs: 3000, idempotencyKey: 'key-c' },
    ]);
  });

  it('両方に未送信があれば、clientTimeMs の古い順に1本の一覧へ合わせる', async () => {
    await appendStudyEvent(
      { sessionId: 'app-1', action: 'stop', clientTimeMs: 5000, idempotencyKey: 'key-app' }, UID,
    );
    mockGetPendingStudyEvents.mockReturnValue([
      { sessionId: 'lock-1', goalId: 'goal-1', action: 'stop', clientTimeMs: 1000, idempotencyKey: 'key-lock' },
    ]);

    const result = await loadPendingStudyOperations(UID);

    expect(result).toEqual([
      { source: 'lockscreen', sessionId: 'lock-1', goalId: 'goal-1', action: 'stop', clientTimeMs: 1000, idempotencyKey: 'key-lock' },
      { source: 'app', sessionId: 'app-1', action: 'stop', clientTimeMs: 5000, idempotencyKey: 'key-app' },
    ]);
  });

  it('同じ idempotencyKey が両方にある場合(重なり)は1件にまとめる', async () => {
    await appendStudyEvent(
      { sessionId: 'dup-1', action: 'stop', clientTimeMs: 1000, idempotencyKey: 'key-dup' }, UID,
    );
    mockGetPendingStudyEvents.mockReturnValue([
      { sessionId: 'dup-1', goalId: 'goal-1', action: 'stop', clientTimeMs: 1000, idempotencyKey: 'key-dup' },
    ]);

    const result = await loadPendingStudyOperations(UID);

    expect(result).toEqual([
      { source: 'app', sessionId: 'dup-1', action: 'stop', clientTimeMs: 1000, idempotencyKey: 'key-dup' },
    ]);
  });

  it('Swift側の読み出しが例外を投げても、JS側だけの一覧を返す(読み出しの失敗)', async () => {
    await appendStudyEvent(
      { sessionId: 'app-only', action: 'stop', clientTimeMs: 1000, idempotencyKey: 'key-app-only' }, UID,
    );
    mockGetPendingStudyEvents.mockImplementation(() => {
      throw new Error('native module unavailable');
    });

    const result = await loadPendingStudyOperations(UID);

    expect(result).toEqual([
      { source: 'app', sessionId: 'app-only', action: 'stop', clientTimeMs: 1000, idempotencyKey: 'key-app-only' },
    ]);
  });

  it('start 操作は checkEnabled を source を問わず引き継ぐ(10-2c がホームの積み上げで使う)', async () => {
    await appendStudyEvent(
      { sessionId: 'app-start', action: 'start', clientTimeMs: 1000, idempotencyKey: 'key-app-start', checkEnabled: true },
      UID,
    );
    mockGetPendingStudyEvents.mockReturnValue([
      { sessionId: 'lock-start', goalId: 'goal-1', action: 'start', clientTimeMs: 2000, idempotencyKey: 'key-lock-start', checkEnabled: false },
    ]);

    const result = await loadPendingStudyOperations(UID);

    expect(result).toEqual([
      { source: 'app', sessionId: 'app-start', action: 'start', clientTimeMs: 1000, idempotencyKey: 'key-app-start', checkEnabled: true },
      { source: 'lockscreen', sessionId: 'lock-start', goalId: 'goal-1', action: 'start', clientTimeMs: 2000, idempotencyKey: 'key-lock-start', checkEnabled: false },
    ]);
  });

  it('他UIDの操作は両方の溜め場所から混ざらない', async () => {
    await appendStudyEvent(
      { sessionId: 'other-uid-session', action: 'stop', clientTimeMs: 1000, idempotencyKey: 'key-other' },
      'other-uid',
    );
    mockGetPendingStudyEvents.mockImplementation((uid: string) =>
      uid === UID ? [] : [
        { sessionId: 'lock-other', goalId: 'goal-1', action: 'stop', clientTimeMs: 1000, idempotencyKey: 'key-lock-other' },
      ],
    );

    const result = await loadPendingStudyOperations(UID);

    expect(result).toEqual([]);
  });
});
