/**
 * 達成・未達成の通知の予約し直し(9-1c。requirements 11「9-1 の詳しい仕様」)に必要な、
 * 今の目標の最小限のデータを読む。activeGoalRepository.ts・homeDataRepository.ts と同じく、
 * 画面(今回は通知の予約)ごとに必要な分だけを専用に読み直す(既存の作りに合わせる)。
 * 判定済みの日の結果(dailyResults)は、ホーム(homeDataRepository.fetchHomeData)と同じ
 * コレクション・絞り込み(users/{uid}/dailyResults の goalId 一致)を読む。
 *
 * @react-native-firebase/* は src/config/firebase.ts と同じ理由で、実際に呼び出す関数の中でだけ
 * require する(型だけ import type で取る)
 */
import type * as RNFBApp from '@react-native-firebase/app';
import type * as RNFBFirestore from '@react-native-firebase/firestore';
import { isValidRestSchedule, type DateKey, type RestSchedule, type StreakDailyResult } from '@shared/index';

export type AchievementGoalInfo = {
  goalId: string;
  startDate: DateKey;
  examDate: DateKey;
  minDailyMinutes: number;
  /** 休みの曜日の設定(9-3h。未指定なら休みなし) */
  restSchedule?: RestSchedule;
};

export type AchievementNotificationData = {
  goal: AchievementGoalInfo;
  dailyResults: readonly StreakDailyResult[];
};

/** dailyResults/{date} の1件を StreakDailyResult に変換する。形が不正なら null */
function parseDailyResult(id: string, data: Record<string, unknown> | undefined): StreakDailyResult | null {
  const goalId = data?.goalId;
  if (typeof goalId !== 'string') {
    return null;
  }
  return { date: id as DateKey, goalId, metMin: data?.metMin === true };
}

/**
 * 有効な目標がない・目標ドキュメントが読めない(値の形が不正)・通信エラー時は null を返す
 * (呼び出し側はこの uid への達成・未達成の通知をすべて取り消す)
 */
export async function fetchAchievementNotificationData(uid: string): Promise<AchievementNotificationData | null> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getApp } = require('@react-native-firebase/app') as typeof RNFBApp;
    const { getFirestore, doc, getDoc, collection, query, where, getDocs } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@react-native-firebase/firestore') as typeof RNFBFirestore;

    const firestore = getFirestore(getApp());

    const userSnapshot = await getDoc(doc(firestore, 'users', uid));
    const activeGoalId = userSnapshot.exists() ? (userSnapshot.data()?.activeGoalId as unknown) : null;
    if (typeof activeGoalId !== 'string' || activeGoalId.length === 0) {
      return null;
    }

    const goalSnapshot = await getDoc(doc(firestore, 'users', uid, 'goals', activeGoalId));
    if (!goalSnapshot.exists()) {
      return null;
    }
    const data = goalSnapshot.data();
    const startDate = data?.startDate;
    const examDate = data?.examDate;
    const minDailyMinutes = data?.minDailyMinutes;
    if (typeof startDate !== 'string' || typeof examDate !== 'string' || typeof minDailyMinutes !== 'number') {
      return null;
    }
    // 9-3h: restSchedule はフィールドがなければ休みなし。形が不正な場合は今の『不正なデータ』と
    // 同じ扱い(null を返し、呼び出し側がこの uid への達成・未達成の通知をすべて取り消す)
    const rawRestSchedule = data?.restSchedule;
    let restSchedule: RestSchedule | undefined;
    if (rawRestSchedule !== undefined) {
      if (!isValidRestSchedule(rawRestSchedule)) {
        return null;
      }
      restSchedule = rawRestSchedule;
    }

    const dailyResultsSnapshot = await getDocs(
      query(collection(firestore, 'users', uid, 'dailyResults'), where('goalId', '==', activeGoalId)),
    );
    const dailyResults = dailyResultsSnapshot.docs
      .map((docSnap) => parseDailyResult(docSnap.id, docSnap.data()))
      .filter((value): value is StreakDailyResult => value !== null);

    return {
      goal: {
        goalId: activeGoalId,
        startDate: startDate as DateKey,
        examDate: examDate as DateKey,
        minDailyMinutes,
        restSchedule,
      },
      dailyResults,
    };
  } catch {
    return null;
  }
}
