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
 * 端末の送信前の計測を足す(8-6f-3・10-2c。requirements 4-6「端末にあってまだサーバーに届いていない計測
 * (停止の送信中・圏外で送れていないもの)も足す。同じ計測を二重に数えない」。problem P-214・P-215):
 * 「停止」はサーバーへの送信(recordStudyEvent/nativeSync)の完了を待たずに画面・ロック画面が戻るため、
 * 停止直後にホームへ切り替えると、サーバーの該当セッションがまだ stopAt=null(計測中)のことがある。
 * JS・Swift の送信待ちを横断して読むヘルパー(pendingStudyOperations.loadPendingStudyOperations。10-2b)で
 * 「停止がまだ届いていないセッションID」を調べ、次の2段階で足す:
 * 1. その sessionId の端末の記録(storage.loadLocalSessions。ログイン中の uid の分だけ)で、サーバーの
 *    一覧にある同じ sessionId の項目を置き換える(未送信ならサーバーに無いので新規に足す。
 *    mergePendingLocalSessions)。アプリ内タイマーで開始した計測は、ロック画面で止められても
 *    端末の記録(storage.ts)に残っている(停止はまだ反映されていなくても起動時の取り込みで残る)ため、
 *    この段階で拾える
 * 2. アプリを開かないままロック画面(Swift)だけで開始・停止した計測は端末の記録(storage.ts)に
 *    一度も残らないため、1で拾いきれない。この場合は Swift 側の送信待ちそのもの(開始・停止・確認)
 *    から1件を組み立てて足す(mergePendingLockscreenStops)。サーバー・端末のどちらかにすでに
 *    記録がある(=1で解決済み、またはすでに stopAt が入っている)場合は触らない(二重に数えない)。
 *    組み立てに必要な「開始」操作が見つからない場合は、データを失わない側に倒して何もしない
 *    (lockscreenSync.ts の reconcileWithLockscreen と同じ考え方)
 * goal の切り替えは送信待ちの列が空になってから行う(6-3a。JS 側の送信待ちだけを見る。2026-12-23
 * ユーザー決定で変更しない)ため、JS 側(mergePendingLocalSessions)の sessionId は必ず今の目標
 * (activeGoalId)の計測になる。一方 Swift 側(App Group の StudySyncQueue)は目標の切り替えと
 * 無関係に溜まるため、目標を切り替えた後も古い goalId 宛ての操作が残り得る(docs/design/
 * 10-2-pending-queue.md 5章。2026-12-23 ユーザー決定でこの残り方自体は受け入れる)。このため
 * mergePendingLockscreenStops は、操作(PendingStudyOperation.goalId。10-2c 差し戻し)が今の目標
 * (activeGoalId)宛てのものだけを対象にし、古い goalId 宛ての操作はホームの積み上げに混ぜない。
 * 計測中(まだ止めていない)のセッションは対象にしない(今までどおりサーバーに同期されてから表示する)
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
import { loadPendingStudyOperations, type PendingStudyOperation } from '@/features/timer/pendingStudyOperations';
import { loadLocalSessions, type LocalStudySession } from '@/features/timer/storage';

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
  /**
   * X投稿に画像を付けるための再連携の案内(10-3g。requirements 12, docs/design/10-3-x-post-image.md
   * 3-2節)を出すかどうかの判定。出す条件: users/{uid}.xLinked が true・xMediaGranted が true でない
   * (項目なしを含む)・未読の「X連携が切れています」(xNotice の kind が relink_required)がない。
   * 10-3(画像付き投稿)は 2026-12-25 ユーザー決定で却下。10-3x でホーム画面(home.tsx)は
   * この値を使わなくなった(案内を出さない)が、コードは残す方針のため計算自体は続ける
   */
  showMediaRelinkNotice: boolean;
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
 * (8-6f-3・10-2c。problem P-214)。
 * - pendingStopSessionIds(JS・Swift どちらが起点の送信待ちかは問わない。10-2b)に入っている
 *   sessionId の端末の記録(uid が一致するものだけ)で、サーバー側の同じ sessionId の項目を
 *   置き換える(サーバーにまだ無ければ新規に足す)。goalId は今の目標(activeGoalId)にする
 *   (送信待ちが残っている間は goal を切り替えられないため、必ず今の目標の計測になる。6-3a)
 * - 計測中(stopAt が null)の端末の記録は対象にしない(今までどおりサーバー同期後に表示する)。
 *   ロック画面だけで開始・停止した計測は端末の記録(storage.ts)に一度も残らないため、
 *   この関数では拾えない(後段の mergePendingLockscreenStops が担当)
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
 * ロック画面(Swift)だけで開始・停止した計測(端末の記録 storage.ts には一度も残らない)を足す
 * (10-2c。problem P-215)。mergePendingLocalSessions のあとに呼ぶ想定。
 *
 * Swift 側の送信待ち(pendingOperations のうち source: 'lockscreen')のうち、**goalId が今の目標
 * (activeGoalId)と一致するものだけ**を対象にする(10-2c 差し戻し)。6-3a で目標を切り替えた後も
 * App Group の StudySyncQueue には古い goalId 宛ての操作が残り得るため(上の import 直下の説明・
 * docs/design/10-2-pending-queue.md 5章)、goalId が無い・今の目標と違う操作は組み立てにも
 * stopAt の穴埋めにも使わない(何もしない)。一致する「停止」がある sessionId ごとに:
 * - すでに sessions(mergePendingLocalSessions 適用後。サーバー由来・端末由来のどちらも含む)に
 *   同じ sessionId があり、stopAt が入っている場合は触らない(すでに届いている・別経路で解決済み。
 *   二重に数えない)。既存セッションの goalId が今の目標と違う場合も触らない(他の目標の記録)
 * - 同じ sessionId が sessions にあり、stopAt が null の場合(「開始」はサーバーに届いたが「停止」は
 *   まだロック画面の送信待ちに残っている)は、その stopAt だけを送信待ちの時刻で置き換える
 * - sessions のどこにも無い場合(「開始」もサーバーに届いていない=完全にロック画面だけで完結した
 *   計測)は、同じ sessionId の goalId が一致する「開始」(source: 'lockscreen')操作から
 *   startAt・checkEnabled を、「確認」(source: 'lockscreen')操作から confirmations を組み立てて
 *   新規に足す。goalId が一致する「開始」操作が見つからない場合は組み立てられないため何もしない
 *   (データを失わない側に倒す。lockscreenSync.ts の reconcileWithLockscreen と同じ考え方)
 */
function mergePendingLockscreenStops(
  sessions: readonly JudgementSession[],
  pendingOperations: readonly PendingStudyOperation[],
  activeGoalId: string,
): readonly JudgementSession[] {
  // 今の目標(activeGoalId)宛ての操作だけを対象にする。古い goalId 宛て・goalId が無い操作は
  // ここでは一切使わない(10-2c 差し戻し)
  const lockscreenOps = pendingOperations.filter(
    (operation) => operation.source === 'lockscreen' && operation.goalId === activeGoalId,
  );
  const stopSessionIds = [
    ...new Set(
      lockscreenOps
        .filter((operation) => operation.action === 'stop')
        .map((operation) => operation.sessionId),
    ),
  ];
  if (stopSessionIds.length === 0) {
    return sessions;
  }

  const latestStopAt = (sessionId: string): number =>
    Math.max(
      ...lockscreenOps
        .filter((operation) => operation.sessionId === sessionId && operation.action === 'stop')
        .map((operation) => operation.clientTimeMs),
    );

  let result = sessions;
  for (const sessionId of stopSessionIds) {
    const existing = result.find((session) => session.id === sessionId);
    if (existing) {
      if (existing.stopAt !== null || existing.goalId !== activeGoalId) {
        continue; // すでに停止済み、または他の目標の記録(二重に数えない・混ぜない)
      }
      const stopAt = latestStopAt(sessionId);
      result = result.map((session) => (session.id === sessionId ? { ...session, stopAt } : session));
      continue;
    }
    const startOperation = lockscreenOps.find(
      (operation) => operation.sessionId === sessionId && operation.action === 'start',
    );
    if (!startOperation) {
      continue; // goalId が一致する開始が分からない間は組み立てない(データを失わない側に倒す)
    }
    const confirmations = lockscreenOps
      .filter((operation) => operation.sessionId === sessionId && operation.action === 'confirm')
      .map((operation) => operation.clientTimeMs)
      .sort((a, b) => a - b);
    result = [
      ...result,
      {
        id: sessionId,
        goalId: activeGoalId,
        startAt: startOperation.clientTimeMs,
        stopAt: latestStopAt(sessionId),
        checkEnabled: startOperation.checkEnabled === true,
        confirmations,
      },
    ];
  }
  return result;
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
    // 10-3g: xLinked・xMediaGranted はサーバーだけが書く(subscriptionRepository.ts が xLinked を
    // 読むのと同じ考え方)。未読の relink_required がある間は、そちらの notice だけを出す(3-1 の4)
    const hasUnreadRelinkNotice = notice !== null && notice.kind === 'relink_required';
    const showMediaRelinkNotice = userData?.xLinked === true
      && userData?.xMediaGranted !== true && !hasUnreadRelinkNotice;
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

    // 端末の送信前の計測を足す(8-6f-3・10-2c・problem P-214・P-215。上の import 直下の説明を参照)
    const pendingOperations = await loadPendingStudyOperations(uid);
    const pendingStopSessionIds = new Set(
      pendingOperations
        .filter((operation) => operation.action === 'stop')
        .map((operation) => operation.sessionId),
    );
    const localSessions = pendingStopSessionIds.size > 0 ? await loadLocalSessions() : [];
    const mergedWithLocalSessions = mergePendingLocalSessions(
      serverSessions,
      localSessions,
      uid,
      activeGoalId,
      pendingStopSessionIds,
    );
    const sessions = mergePendingLockscreenStops(mergedWithLocalSessions, pendingOperations, activeGoalId);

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
        showMediaRelinkNotice,
      },
    };
  } catch {
    return { status: 'error' };
  }
}
