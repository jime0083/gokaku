/**
 * 9-2b「先週のまとめ」ポップアップをその週(アカウントごと)に出したことを端末に覚える、
 * 実際の読み書き(requirements 11「9-2 の詳しい仕様」)。
 * 「Import this singleton from every JS writer」(accountOperationRuntime.ts)の方針どおり、
 * ログアウト・アカウント削除と競合しないよう accountOperationGate.runNormal の中で読み書きする
 * (ensureDeviceToken.ts・relinkIntentStorage.ts と同じ考え方)。
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { DateKey } from '@shared/index';

import { accountOperationGate } from '@/features/account/accountOperationRuntime';

import {
  parseWeeklySummaryNotice, weeklySummaryNoticeKey, type WeeklySummaryNotice,
} from './weeklySummaryNoticeData';

/** 保存されていない・形が不正な場合は null(その週はまだ出していないものとして扱う) */
export async function loadWeeklySummaryNotice(uid: string): Promise<WeeklySummaryNotice | null> {
  return accountOperationGate.runNormal(uid, async (lease) => {
    const key = weeklySummaryNoticeKey(uid);
    const raw = await AsyncStorage.getItem(key);
    lease.assertCurrentUid();
    return raw === null ? null : parseWeeklySummaryNotice(key, raw);
  });
}

/**
 * 「閉じる」を押したときに呼ぶ。その週(weekStart)を端末に覚え、以後その週はもう出さない。
 * 戻り値の isFirstSummary は、このアカウントで初めて「先週のまとめ」を閉じたかどうか
 * (9-2c がレビューのお願いを出すかどうかの判断に使う。レビューの呼び出し自体はここでは行わない)。
 */
export async function markWeeklySummaryShown(
  uid: string,
  weekStart: DateKey,
): Promise<{ isFirstSummary: boolean }> {
  return accountOperationGate.runNormal(uid, async (lease) => {
    const key = weeklySummaryNoticeKey(uid);
    const raw = await AsyncStorage.getItem(key);
    lease.assertCurrentUid();
    const previous = raw === null ? null : parseWeeklySummaryNotice(key, raw);
    const value: WeeklySummaryNotice = { version: 1, uid, lastShownWeekStart: weekStart };
    await AsyncStorage.setItem(key, JSON.stringify(value));
    lease.assertCurrentUid();
    return { isFirstSummary: previous === null };
  });
}
