/**
 * openNotificationPermissionSettings(8-15b。requirements 4-6, 2026-12-15 ユーザー決定)の
 * 「ネイティブモジュールが無い」場合のユニットテスト。
 *
 * modules/study-sync/src/StudySyncModule を import すると requireNativeModule が即座に実行され、
 * Jest(ネイティブモジュール未登録)環境では例外になる(lockscreenSync.ts・studySyncAuthContext.test.ts
 * と同じ理由)。この事実を使い、ここでは StudySyncModule をモックしないまま呼び出し、
 * require の失敗を捕まえて expo-linking の openSettings() にフォールバックすることを確認する。
 * studyCheckNotifications.test.ts は StudySyncModule をモックしているため、同じファイル内で
 * 「モジュールが無い」場合は確認できない(jest.mock はファイル先頭へ hoist され、同じモジュールへの
 * モックの有無をテストごとに切り替えられないため、ファイルを分ける)
 */
import * as Linking from 'expo-linking';

import { openNotificationPermissionSettings } from '@/features/timer/studyCheckNotifications';

jest.mock('expo-linking', () => ({ openSettings: jest.fn() }));

describe('openNotificationPermissionSettings: ネイティブモジュールが無い場合', () => {
  beforeEach(() => jest.clearAllMocks());

  it('require が失敗しても落ちず、expo-linking の openSettings(このアプリの設定の画面)にフォールバックする', async () => {
    await expect(openNotificationPermissionSettings()).resolves.toBeUndefined();

    expect(Linking.openSettings).toHaveBeenCalledTimes(1);
  });

  it('openSettings も失敗しても落ちない', async () => {
    (Linking.openSettings as jest.Mock).mockRejectedValueOnce(new Error('settings error'));

    await expect(openNotificationPermissionSettings()).resolves.toBeUndefined();
  });
});
