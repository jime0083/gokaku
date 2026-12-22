/**
 * weeklySummaryNoticeStorage.ts(9-2b)のユニットテスト。
 * ensureDeviceToken.test.ts・relinkIntentStorage.test.ts と同じ理由で、accountOperationGate の
 * 依存(native の isAccountOperationBlocked・checkpoint・getCurrentUid)を差し替えた実物のゲートを使う
 * (require で読み込み、jest.mock の factory が未初期化の mock 変数を参照するのを避ける)。
 */
import { createAccountOperationGate } from '@/features/account/accountOperationGate';
import { weeklySummaryNoticeKey } from '../weeklySummaryNoticeData';

type Storage = typeof import('../weeklySummaryNoticeStorage');
const UID = 'owner/a:% 日本';
const OTHER = 'owner-b';
const ownKey = weeklySummaryNoticeKey(UID);
const otherKey = weeklySummaryNoticeKey(OTHER);

let storage: Storage;
let uid: string | null;
let blocked: boolean;
let data: Map<string, string>;
let getItem: jest.Mock;
let setItem: jest.Mock;
let removeItem: jest.Mock;

beforeEach(() => {
  jest.resetModules();
  uid = UID;
  blocked = false;
  data = new Map();
  getItem = jest.fn(async (key: string) => data.get(key) ?? null);
  setItem = jest.fn(async (key: string, raw: string) => { data.set(key, raw); });
  removeItem = jest.fn(async (key: string) => { data.delete(key); });
  const gate = createAccountOperationGate({
    getCurrentUid: () => uid,
    getAccountCompletionConfirmed: () => false,
    readDurableBlocked: async () => blocked,
  });
  jest.doMock('@/features/account/accountOperationRuntime', () => ({ accountOperationGate: gate }));
  jest.doMock('@react-native-async-storage/async-storage', () => ({
    __esModule: true, default: { getItem, setItem, removeItem },
  }));
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  storage = require('../weeklySummaryNoticeStorage') as Storage;
});

afterEach(() => {
  for (const name of ['@/features/account/accountOperationRuntime', '@react-native-async-storage/async-storage']) {
    jest.dontMock(name);
  }
});

it('marks the first close as isFirstSummary, later closes as not first, isolated per UID', async () => {
  await expect(storage.loadWeeklySummaryNotice(UID)).resolves.toBeNull();

  await expect(storage.markWeeklySummaryShown(UID, '2026-12-14')).resolves.toEqual({ isFirstSummary: true });
  expect(setItem).toHaveBeenCalledWith(ownKey, JSON.stringify({ version: 1, uid: UID, lastShownWeekStart: '2026-12-14' }));
  await expect(storage.loadWeeklySummaryNotice(UID)).resolves.toEqual(
    { version: 1, uid: UID, lastShownWeekStart: '2026-12-14' },
  );

  // 翌週の「閉じる」は同じアカウントの2回目なので isFirstSummary は false、保存も新しい週に更新される
  await expect(storage.markWeeklySummaryShown(UID, '2026-12-21')).resolves.toEqual({ isFirstSummary: false });
  await expect(storage.loadWeeklySummaryNotice(UID)).resolves.toEqual(
    { version: 1, uid: UID, lastShownWeekStart: '2026-12-21' },
  );

  // 別アカウントは独立して「初めて」を持つ(ログイン中のユーザーを切り替えて確認する)
  uid = OTHER;
  await expect(storage.loadWeeklySummaryNotice(OTHER)).resolves.toBeNull();
  await expect(storage.markWeeklySummaryShown(OTHER, '2026-12-14')).resolves.toEqual({ isFirstSummary: true });
  expect([...data.keys()].sort()).toEqual([ownKey, otherKey].sort());
});

it('treats malformed stored data as not-yet-shown and overwrites it (low-risk cached flag)', async () => {
  data.set(ownKey, '{not-json');
  await expect(storage.loadWeeklySummaryNotice(UID)).resolves.toBeNull();
  await expect(storage.markWeeklySummaryShown(UID, '2026-12-14')).resolves.toEqual({ isFirstSummary: true });
  expect(JSON.parse(data.get(ownKey)!)).toEqual({ version: 1, uid: UID, lastShownWeekStart: '2026-12-14' });
});

it.each(['loadWeeklySummaryNotice'] as const)(
  '%s rejects invalid or foreign requested UID before storage access', async (operation) => {
    for (const requested of ['', ' ', OTHER]) {
      await expect(storage[operation](requested)).rejects.toThrow();
    }
    expect(getItem).not.toHaveBeenCalled();
  },
);

it('markWeeklySummaryShown rejects invalid or foreign requested UID before storage access', async () => {
  for (const requested of ['', ' ', OTHER]) {
    await expect(storage.markWeeklySummaryShown(requested, '2026-12-14')).rejects.toThrow();
  }
  expect(getItem).not.toHaveBeenCalled();
  expect(setItem).not.toHaveBeenCalled();
});

it('rejects while a logout/account-deletion operation holds the gate blocked', async () => {
  blocked = true;
  await expect(storage.loadWeeklySummaryNotice(UID)).rejects.toThrow('normal-blocked');
  await expect(storage.markWeeklySummaryShown(UID, '2026-12-14')).rejects.toThrow('normal-blocked');
  expect(getItem).not.toHaveBeenCalled();
  expect(setItem).not.toHaveBeenCalled();
});

it('rejects a UID change discovered mid-operation without mutating storage', async () => {
  getItem.mockImplementationOnce(async (key: string) => {
    uid = OTHER;
    return data.get(key) ?? null;
  });
  await expect(storage.markWeeklySummaryShown(UID, '2026-12-14')).rejects.toThrow();
  expect(setItem).not.toHaveBeenCalled();
});
