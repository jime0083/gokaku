/**
 * 「勉強中？」確認による計測の自動停止(requirements 3-2)と、1回の計測の16時間の上限(requirements 12。problem P-027)。
 *
 * 仕様:
 * - 確認ON: 計測開始から STUDY_CHECK_INTERVAL_MS ごとに確認を出す(k 回目 = 開始 + k × 間隔、k ≥ 1)。
 *   確認から STUDY_CHECK_RESPONSE_WINDOW_MS 以内に応答がなければ、その確認を出した時刻で計測を停止する
 *   (無応答の時間は加算しない)
 * - 確認OFF: 確認なし
 * - 16時間の上限(確認の ON/OFF に関係なく効く。2026-12-23 ユーザー決定): 計測開始(startAt)から
 *   STUDY_TIME_LIMIT_MS(16時間)経過した時点で、計測が終わったものとして扱う(endReason: 'time_limit'、
 *   endAt = startAt + STUDY_TIME_LIMIT_MS の固定値)。確認ONで応答し続けた場合も、この上限には関係なく16時間で止まる。
 *   手動停止・確認の時間切れ(check_timeout)による終了時刻が16時間より前ならそのまま(今どおり)、
 *   16時間以上(ちょうど16時間を含む)ならこちらが優先する(現実には起きなかった計測を「あったこと」にはしない)
 *
 * 応答の対応づけ:
 * - 確認時刻 t_k に対し、t_k ≤ 応答時刻 ≤ t_k + 応答期限 の応答を「t_k への応答」とみなす(両端を含む)
 * - どの確認の範囲にも入らない応答(確認前・期限後・開始前など)は無視する
 *   (間隔 > 応答期限 のため、1つの応答が2つの確認に対応することはない)
 *
 * 無応答の確定:
 * - 応答期限(t_k + 応答期限)を「過ぎた」時点で無応答が確定する(期限ちょうどの応答は有効)
 * - 停止済み: 停止時刻が応答期限より後なら無応答が確定し、check_timeout(停止時刻 = t_k)が手動停止より優先する。
 *   応答期限より前(期限ちょうどを含む)に手動停止した場合は、自動停止は起きていないので manual
 * - 計測中: now が応答期限を過ぎていない確認は未確定とし、停止扱いにしない(now まで計測中)
 *
 * 0:00 判定(now = 0:00)で応答期限が 0:00 以降の確認(例: 23:55 の確認、期限 0:05)は未確定のため、
 * 0:00 時点では計測中として扱い、前日分は 0:00 まで加算する(requirements 3-3「0:00 時点で計測中の
 * セッションは 0:00 までの分を前日分として判定に含める」)。後で無応答が確定した場合、再計算すると停止時刻は
 * 確認時刻(23:55)になるが、0:00 判定の結果は確定済みとして変えない。
 *
 * 間隔・応答期限の引数(5-3e-2): resolveSessionEnd・findPendingCheckAt・nextUnansweredCheckAt は
 * 間隔(intervalMs)・応答期限(responseWindowMs)を引数で受け取れる(既定値は STUDY_CHECK_INTERVAL_MS・
 * STUDY_CHECK_RESPONSE_WINDOW_MS=本番の120分・10分。2026-12-09 に60分から変更。3-14)。開発ビルドだけ
 * 短い値に切り替える仕組みは shared の外(src/features/timer/studyCheckDevOverride.ts)にあり、
 * shared はその値を受け取るだけの純粋な関数のままにする
 * (0:00 判定(dailyJudgement.ts・homeSummary.ts)は常に既定値=本番の値で呼ぶ)
 */

import {
  aggregateDailyStudyMinutes,
  aggregateDailyStudyMs,
  type DailyTotals,
  MS_PER_MINUTE,
  type StudySession,
} from './studyTime';

/** 「勉強中？」確認の間隔(計測開始から120分ごと。2026-12-09 に60分から変更。3-14) */
export const STUDY_CHECK_INTERVAL_MS = 120 * MS_PER_MINUTE;

/** 「勉強中？」確認の応答期限(確認から10分以内) */
export const STUDY_CHECK_RESPONSE_WINDOW_MS = 10 * MS_PER_MINUTE;

/**
 * 1回の計測の上限(16時間。requirements 12。2026-12-23 ユーザー決定)。
 * 「勉強中？」確認の ON/OFF に関係なく、計測開始からこの時間が経過した時点で計測が終わったものとして扱う。
 * mokuhyo.txt の1日の目標勉強時間の入力上限(16時間)と値は一致するが、別の目的の定数(偶然の一致。
 * docs/design/10-1-timer-limits.md 5章)。他の値(例: mokuhyo.txt の上限)が変わってもこの定数は連動しない
 */
export const STUDY_TIME_LIMIT_MS = 16 * 60 * MS_PER_MINUTE;

/** 確認設定と応答時刻を持つ計測セッション(Firestore の sessions に対応) */
export type CheckedStudySession = StudySession & {
  /** 計測開始時点の「勉強中？」確認の ON/OFF */
  checkEnabled: boolean;
  /** 「勉強中」と応答した時刻(epoch ミリ秒)の配列。順不同 */
  confirmations: readonly number[];
};

/** 終了理由。running は now 時点で計測中(終了時刻は now)。time_limit は16時間の上限による終了 */
export type SessionEndReason = 'manual' | 'check_timeout' | 'running' | 'time_limit';

/** 実効的な終了時刻と終了理由 */
export type SessionEnd = { endAt: number; endReason: SessionEndReason };

function assertFiniteTime(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${name} は有限の数値(epoch ミリ秒)である必要があります: ${value}`);
  }
}

function assertSession(session: CheckedStudySession, now: number): void {
  assertFiniteTime(session.startAt, 'startAt');
  assertFiniteTime(now, 'now');
  if (session.stopAt !== null) {
    assertFiniteTime(session.stopAt, 'stopAt');
    if (session.stopAt < session.startAt) {
      throw new RangeError(`停止時刻が開始時刻より前です: ${session.startAt}〜${session.stopAt}`);
    }
  } else if (now < session.startAt) {
    throw new RangeError(
      `計測中のセッションで now が開始時刻より前です: ${session.startAt}〜${now}`,
    );
  }
  session.confirmations.forEach((at) => assertFiniteTime(at, 'confirmations の要素'));
}

/**
 * 確認による自動停止・16時間の上限を反映した、実効的な終了時刻と終了理由を求める。
 * - 停止済みで、停止時刻より前に無応答が確定した確認があれば、最初のその確認時刻で check_timeout
 * - それ以外の停止済みは停止時刻で manual
 * - 計測中で無応答が確定した確認がなければ now で running
 * - 上の結果が指す時刻(停止済みは endAt、計測中は now)が開始から STUDY_TIME_LIMIT_MS(16時間)以上
 *   経過していれば、endAt = startAt + STUDY_TIME_LIMIT_MS・endReason: 'time_limit' で上書きする
 *   (確認の ON/OFF に関係なく効く。2026-12-23 ユーザー決定)
 *
 * intervalMs・responseWindowMs(5-3e-2): 既定値は本番の値(120分・10分)。開発ビルドで短い値を使うときは
 * 呼び出し側(src/features/timer/useTimerSession.ts)が渡す
 */
export function resolveSessionEnd(
  session: CheckedStudySession,
  now: number,
  intervalMs: number = STUDY_CHECK_INTERVAL_MS,
  responseWindowMs: number = STUDY_CHECK_RESPONSE_WINDOW_MS,
): SessionEnd {
  assertSession(session, now);
  const { startAt, stopAt, checkEnabled, confirmations } = session;
  const fallback: SessionEnd =
    stopAt === null ? { endAt: now, endReason: 'running' } : { endAt: stopAt, endReason: 'manual' };
  let preLimit = fallback;
  if (checkEnabled) {
    // 無応答が確定する境界: 停止済みは停止時刻、計測中は now。この時刻より前に期限を過ぎた確認だけを判定する
    const decidedUntil = stopAt ?? now;
    for (
      let checkAt = startAt + intervalMs;
      checkAt < decidedUntil;
      checkAt += intervalMs
    ) {
      const deadline = checkAt + responseWindowMs;
      const answered = confirmations.some((at) => at >= checkAt && at <= deadline);
      if (answered) {
        continue;
      }
      if (deadline < decidedUntil) {
        preLimit = { endAt: checkAt, endReason: 'check_timeout' };
      }
      // 応答期限前に停止した、または now が応答期限を過ぎていない(未確定)。以降の確認は出ていない
      break;
    }
  }
  const limitAt = startAt + STUDY_TIME_LIMIT_MS;
  const reachedAt = preLimit.endReason === 'running' ? now : preLimit.endAt;
  if (reachedAt >= limitAt) {
    return { endAt: limitAt, endReason: 'time_limit' };
  }
  return preLimit;
}

/**
 * 計測中(stopAt が null)のセッションについて、今まさに応答待ちの確認があれば、その確認時刻(t_k)を返す。
 * 「応答待ち」= 確認時刻 t_k ≤ now ≤ t_k + 応答期限(両端を含む。resolveSessionEnd の応答判定と同じ境界)
 * かつ、まだその確認に応答していない。確認OFF、または応答待ちの確認がなければ null
 * (5-2b: どのタブでも画面の上に重ねて「勉強中？」を表示するための判定に使う)
 *
 * intervalMs・responseWindowMs(5-3e-2): 既定値は本番の値(120分・10分)
 */
export function findPendingCheckAt(
  session: CheckedStudySession,
  now: number,
  intervalMs: number = STUDY_CHECK_INTERVAL_MS,
  responseWindowMs: number = STUDY_CHECK_RESPONSE_WINDOW_MS,
): number | null {
  assertSession(session, now);
  const { startAt, checkEnabled, confirmations } = session;
  if (!checkEnabled) {
    return null;
  }
  for (
    let checkAt = startAt + intervalMs;
    checkAt <= now;
    checkAt += intervalMs
  ) {
    const deadline = checkAt + responseWindowMs;
    if (now > deadline) {
      // この確認はすでに無応答が確定している(resolveSessionEnd が計測を止める対象)。次の確認を見る
      continue;
    }
    const answered = confirmations.some((at) => at >= checkAt && at <= deadline);
    return answered ? null : checkAt;
  }
  return null;
}

/**
 * まだ応答していない最初の確認の時刻(5-2c: ローカル通知を予約する時刻を決めるため)。
 * 計測中(stopAt が null)のセッションに使う。まだ先(now より後)の確認でも返す(前もって予約できるようにする)。
 * 確認OFFなら null。confirmations に記録済みの確認は順に飛ばす(k=1,2,… と順番に見て、
 * 応答期限内に応答が1件もない最初の確認を返す)
 *
 * intervalMs・responseWindowMs(5-3e-2): 既定値は本番の値(120分・10分)
 */
export function nextUnansweredCheckAt(
  session: CheckedStudySession,
  intervalMs: number = STUDY_CHECK_INTERVAL_MS,
  responseWindowMs: number = STUDY_CHECK_RESPONSE_WINDOW_MS,
): number | null {
  assertFiniteTime(session.startAt, 'startAt');
  const { startAt, checkEnabled, confirmations } = session;
  if (!checkEnabled) {
    return null;
  }
  for (
    let checkAt = startAt + intervalMs;
    ;
    checkAt += intervalMs
  ) {
    const deadline = checkAt + responseWindowMs;
    const answered = confirmations.some((at) => at >= checkAt && at <= deadline);
    if (!answered) {
      return checkAt;
    }
  }
}

/**
 * 確認による自動停止を反映したセッション(2-1 の集計関数にそのまま渡せる形)。
 * 計測中(running)は stopAt を null のまま返す。入力は変更しない。
 */
export function toEffectiveSession(session: CheckedStudySession, now: number): StudySession {
  const { endAt, endReason } = resolveSessionEnd(session, now);
  return { startAt: session.startAt, stopAt: endReason === 'running' ? null : endAt };
}

/** 複数セッション → 確認による自動停止を反映した日付キーごとの勉強時間(ミリ秒) */
export function aggregateEffectiveDailyStudyMs(
  sessions: readonly CheckedStudySession[],
  now: number,
): DailyTotals {
  return aggregateDailyStudyMs(
    sessions.map((session) => toEffectiveSession(session, now)),
    now,
  );
}

/**
 * 複数セッション → 確認による自動停止を反映した日付キーごとの勉強時間(分・整数)。
 * 日割り・重なりの扱い・分への切り捨ては aggregateDailyStudyMinutes(requirements 3-1)と同じ。
 */
export function aggregateEffectiveDailyStudyMinutes(
  sessions: readonly CheckedStudySession[],
  now: number,
): DailyTotals {
  return aggregateDailyStudyMinutes(
    sessions.map((session) => toEffectiveSession(session, now)),
    now,
  );
}
