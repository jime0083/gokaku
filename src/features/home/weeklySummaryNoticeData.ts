/**
 * 9-2b「先週のまとめ」ポップアップをその週(アカウントごと)に出したことを端末に覚える保存の
 * 純粋な形(requirements 11「9-2 の詳しい仕様」)。
 *
 * アカウントごとに独立して持つため、subscriptionCache.ts・relinkIntentData.ts と同じ
 * prefix + encodeURIComponent(uid) の形にする(複数アカウントが同じ端末を使っても混ざらない)。
 * ここは AsyncStorage を扱わない(key 導出・parse のみ)。実際の読み書きは
 * weeklySummaryNoticeStorage.ts、ログアウト・アカウント削除の後片付けへの組み込みは
 * src/features/account/localAccountData.ts が行う。
 */
import { isValidDateKey, type DateKey } from '@shared/index';

export const WEEKLY_SUMMARY_NOTICE_PREFIX = 'home:weeklySummaryNotice:v1:';

export type WeeklySummaryNotice = Readonly<{
  version: 1;
  uid: string;
  /** 直近で「閉じる」を押して消した週の月曜日(DateKey)。この週はもう出さない */
  lastShownWeekStart: DateKey;
}>;

export function weeklySummaryNoticeKey(uid: string): string {
  if (typeof uid !== 'string' || uid.trim().length === 0) {
    throw new Error('weekly-summary-notice-invalid-uid');
  }
  return WEEKLY_SUMMARY_NOTICE_PREFIX + encodeURIComponent(uid);
}

/** Pure ownership validation shared with account cleanup(localAccountData.ts)。呼び出し側で正規化しない。 */
export function parseWeeklySummaryNotice(key: string, raw: string): WeeklySummaryNotice | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return null;
    }
    const record = value as Record<string, unknown>;
    if (
      Object.keys(record).sort().join(',') !== 'lastShownWeekStart,uid,version' ||
      record.version !== 1 ||
      typeof record.uid !== 'string' ||
      key !== weeklySummaryNoticeKey(record.uid) ||
      typeof record.lastShownWeekStart !== 'string' ||
      !isValidDateKey(record.lastShownWeekStart)
    ) {
      return null;
    }
    return { version: 1, uid: record.uid, lastShownWeekStart: record.lastShownWeekStart };
  } catch {
    return null;
  }
}
