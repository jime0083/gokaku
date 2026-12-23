/**
 * ホーム画面(6-1)が必要とするデータの読み込み(画面から切り離した層)。
 *
 * 積み上げ時間の計算(shared/homeSummary.ts)には、現在の目標の開始日〜今日までの
 * 判定済みの日(dailyResults)と、判定していない日の計測(sessions)が必要になる。
 * 端末内の保存(src/features/timer/storage.ts)は「今日の勉強時間」の表示にしか使わないため
 * 今日と昨日にかかる分しか残していない(pruneOldSessions)。課金切れで何日も判定されなかった期間が
 * あると、その間のセッションは端末からは失われているため、サーバー(Firestore の
 * users/{uid}/sessions)から現在の目標(goalId)の分をすべて読む(requirements 3-3)。
 * dailyResults も同様に、現在の目標の分をすべて Firestore から読む。
 *
 * セキュリティルール(firestore.rules)は users/{uid} 配下を本人が読める
 * (`match /{document=**} { allow read: if isOwner(uid); }`)ため、
 * サブコレクション(goals・dailyResults・sessions)への where 絞り込みのクエリも本人は実行できる。
 *
 * 端末の送信前の計測を足す(8-6f-3。requirements 4-6「端末にあってまだサーバーに届いていない計測
 * (停止の送信中・圏外で送れていないもの)も足す。同じ計測を二重に数えない」。problem P-214):
 * 「停止」はサーバーへの送信(recordStudyEvent)の完了を待たずに画面が戻るため、停止直後にホームへ
 * 切り替えると、サーバーの該当セッションがまだ stopAt=null(計測中)のことがある。送信待ちの列
 * (studyEventQueue.loadPendingStopSessionIds)で「停止がまだ届いていないセッションID」を調べ、
 * その sessionId の端末の記録(storage.loadLocalSessions。ログイン中の uid の分だけ)で、サーバーの
 * 一覧にある同じ sessionId の項目を置き換える(未送信ならサーバーに無いので新規に足す)。
 * goal の切り替えは送信待ちの列が空になってから行う(6-3a)ため、この一覧に入っている sessionId は
 * 必ず今の目標(activeGoalId)の計測になる。計測中(まだ止めていない)のセッションは対象にしない
 * (今までどおりサーバーに同期されてから表示する)
 *
 * @react-native-firebase/* は src/config/firebase.ts と同じ理由で、実際に呼び出す関数の中でだけ
 * require する(型だけ import type で取る)
 */
import type * as RNFBApp from '@react-native-firebase/app';
import type * as RNFBFirestore from '@react-native-firebase/firestore';
import {
  isValidRestSchedule, readXNotice,
  type DateKey, type HomeDailyResult, type HomeGoal, type JudgementSession, type XNotice, type XNoticeKind,
} from '@shared/index';

import { getCurrentUid } from '@/config/firebase';
import { resolveGoalDisplayName, type GoalDisplayName } from '@/features/goals/goalDisplayName';
import { loadLocalSessions, type LocalStudySession } from '@/features/timer/storage';
import { loadPendingStopSessionIds } from '@/features/timer/studyEventQueue';

/** 最新の未読X通知と、承認済みの表示文言(requirements 4-6)。 */
export type HomeNotice = (XNotice & { message: string }) | null;

const NOTICE_MESSAGES: Record<XNoticeKind, string> = {
  post_failed: 'Xへの投稿に失敗しました',
  unknown_post: '投稿結果を確認できませんでした',
  relink_required: 'X連携が切れています',
};

export type HomeData = {
  goalId: string;
  goal: HomeGoal;
  /** ホーム上部「○○まであと○日」の○○(requirements 4-6、2026-12-15 ユーザー決定。8-14) */
  goalName: GoalDisplayName;
  dailyResults: readonly HomeDailyResult[];
  sessions: readonly JudgementSession[];
  notice: HomeNotice;
  /**
   * 目標の restSchedule フィールドがあるのに形が不正だった(9-3h)。ホーム本体(goal.restSchedule は
   * undefined のまま)は壊さず、先週のまとめ(weeklySummaryGate.ts)だけを出さないために使う
   */
  restScheduleInvalid: boolean;
};

export type HomeDataResult =
  | { status: 'ok'; data: HomeData }
  /** ログインしていない・有効な目標がない(本来のユーザーには起きない。timer.tsx と同じ開発用フォールバック) */
  | { status: 'no_goal' }
  /** 通信エラー・データの形が不正などで読み込めなかった(requirements 4-8) */
  | { status: 'error' };

/**
 * goals/{goalId} のうち、ホームの計算(shared/homeSummary.ts)・先週のまとめ(9-3h)に必要な項目を取り出す。
 * startDate・examDate・targetHours の形が不正なら null(ホーム全体が読めない。今までどおり)。
 * restSchedule はフィールドがなければ「休みなし」(undefined のまま)、あれば isValidRestSchedule で
 * 検査し、妥当なら goal.restSchedule に入れる。形が不正なら goal.restSchedule は undefined のままにして
 * ホーム本体を壊さず、restScheduleInvalid を true にして呼び出し側(先週のまとめ)だけを止める
 */
function parseGoal(data: Record<string, unknown> | undefined): { goal: HomeGoal; restScheduleInvalid: boolean } | null {
  const startDate = data?.startDate;
  const examDate = data?.examDate;
  const targetHours = data?.targetHours;
  if (typeof startDate !== 'string' || typeof examDate !== 'string' || typeof targetHours !== 'number') {
    return null;
  }
  const rawRestSchedule = data?.restSchedule;
  if (rawRestSchedule === undefined) {
    return {
      goal: { startDate: startDate as DateKey, examDate: examDate as DateKey, targetHours },
      restScheduleInvalid: false,
    };
  }
  if (!isValidRestSchedule(rawRestSchedule)) {
    return {
      goal: { startDate: startDate as DateKey, examDate: examDate as DateKey, targetHours },
      restScheduleInvalid: true,
    };
  }
  return {
    goal: {
      startDate: startDate as DateKey, examDate: examDate as DateKey, targetHours,
      restSchedule: rawRestSchedule,
    },
    restScheduleInvalid: false,
  };
}

/** dailyResults/{date} の1件を HomeDailyResult に変換する。形が不正なら null */
function parseDailyResult(id: string, data: Record<string, unknown> | undefined): HomeDailyResult | null {
  const goalId = data?.goalId;
  const studiedMinutes = data?.studiedMinutes;
  if (typeof goalId !== 'string' || typeof studiedMinutes !== 'number') {
    return null;
  }
  return {
    date: id as DateKey,
    goalId,
    studiedMinutes,
    metMin: data?.metMin === true,
    metGoal: data?.metGoal === true,
  };
}

/** sessions/{sessionId} の1件を JudgementSession に変換する。形が不正なら null */
function parseSession(id: string, data: Record<string, unknown> | undefined): JudgementSession | null {
  const goalId = data?.goalId;
  const startAt = data?.startAt;
  if (typeof goalId !== 'string' || typeof startAt !== 'number') {
    return null;
  }
  const stopAt = data?.stopAt;
  const confirmations = data?.confirmations;
  return {
    id,
    goalId,
    startAt,
    stopAt: typeof stopAt === 'number' ? stopAt : null,
    checkEnabled: data?.checkEnabled === true,
    confirmations: Array.isArray(confirmations)
      ? confirmations.filter((value): value is number => typeof value === 'number')
      : [],
  };
}

/**
 * サーバーの sessions(goalId で絞り込み済み)に、端末にあってまだ届いていない「停止」を足す
 * (8-6f-3。problem P-214)。
 * - pendingStopSessionIds に入っている sessionId の端末の記録(uid が一致するものだけ)で、
 *   サーバー側の同じ sessionId の項目を置き換える(サーバーにまだ無ければ新規に足す)。
 *   goalId は今の目標(activeGoalId)にする(送信待ちが残っている間は goal を切り替えられないため、
 *   必ず今の目標の計測になる。6-3a)
 * - 計測中(stopAt が null)の端末の記録は対象にしない(今までどおりサーバー同期後に表示する)
 */
function mergePendingLocalSessions(
  serverSessions: readonly JudgementSession[],
  localSessions: readonly LocalStudySession[],
  uid: string,
  activeGoalId: string,
  pendingStopSessionIds: ReadonlySet<string>,
): readonly JudgementSession[] {
  const pendingLocal = localSessions.filter(
    (session) =>
      session.uid === uid && session.stopAt !== null && pendingStopSessionIds.has(session.sessionId),
  );
  if (pendingLocal.length === 0) {
    return serverSessions;
  }
  const pendingIds = new Set(pendingLocal.map((session) => session.sessionId));
  const kept = serverSessions.filter((session) => session.id === undefined || !pendingIds.has(session.id));
  const converted: JudgementSession[] = pendingLocal.map((session) => ({
    id: session.sessionId,
    goalId: activeGoalId,
    startAt: session.startAt,
    stopAt: session.stopAt as number,
    checkEnabled: session.checkEnabled,
    confirmations: session.confirmations,
  }));
  return [...kept, ...converted];
}

/**
 * ホーム画面に必要なデータを読む(requirements 4-6, 3-3, 5)。
 * ログインしていない・有効な目標がない場合は 'no_goal'、通信エラー・データの形が不正な場合は 'error' を返す
 * (この関数の中で例外を投げない。呼び出し側は結果の status だけを見ればよい)
 */
export async function fetchHomeData(): Promise<HomeDataResult> {
  const uid = getCurrentUid();
  if (!uid) {
    return { status: 'no_goal' };
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getApp } = require('@react-native-firebase/app') as typeof RNFBApp;
    const { getFirestore, doc, getDoc, collection, query, where, getDocs } =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@react-native-firebase/firestore') as typeof RNFBFirestore;

    const firestore = getFirestore(getApp());

    const userSnapshot = await getDoc(doc(firestore, 'users', uid));
    const userData = userSnapshot.exists() ? userSnapshot.data() : undefined;
    const storedNotice = readXNotice(userData?.xNotice);
    const notice: HomeNotice = storedNotice !== null && storedNotice.readAt === null
      ? { ...storedNotice, message: NOTICE_MESSAGES[storedNotice.kind] }
      : null;
    const activeGoalId: unknown = userData?.activeGoalId;
    if (typeof activeGoalId !== 'string' || activeGoalId.length === 0) {
      return { status: 'no_goal' };
    }

    const goalSnapshot = await getDoc(doc(firestore, 'users', uid, 'goals', activeGoalId));
    if (!goalSnapshot.exists()) {
      return { status: 'no_goal' };
    }
    const goalData = goalSnapshot.data();
    const parsedGoal = parseGoal(goalData);
    if (!parsedGoal) {
      return { status: 'error' };
    }
    const { goal, restScheduleInvalid } = parsedGoal;
    const goalName = resolveGoalDisplayName(goalData);
    if (!goalName) {
      return { status: 'error' };
    }

    const dailyResultsSnapshot = await getDocs(
      query(collection(firestore, 'users', uid, 'dailyResults'), where('goalId', '==', activeGoalId)),
    );
    const dailyResults = dailyResultsSnapshot.docs
      .map((docSnap) => parseDailyResult(docSnap.id, docSnap.data()))
      .filter((value): value is HomeDailyResult => value !== null);

    const sessionsSnapshot = await getDocs(
      query(collection(firestore, 'users', uid, 'sessions'), where('goalId', '==', activeGoalId)),
    );
    const serverSessions = sessionsSnapshot.docs
      .map((docSnap) => parseSession(docSnap.id, docSnap.data()))
      .filter((value): value is JudgementSession => value !== null);

    // 端末の送信前の計測を足す(8-6f-3・problem P-214。上の import 直下の説明を参照)
    const pendingStopSessionIds = await loadPendingStopSessionIds(uid);
    const localSessions = pendingStopSessionIds.size > 0 ? await loadLocalSessions() : [];
    const sessions = mergePendingLocalSessions(
      serverSessions,
      localSessions,
      uid,
      activeGoalId,
      pendingStopSessionIds,
    );

    return {
      status: 'ok',
      data: {
        goalId: activeGoalId,
        goal,
        goalName,
        dailyResults,
        sessions,
        notice,
        restScheduleInvalid,
      },
    };
  } catch {
    return { status: 'error' };
  }
}
