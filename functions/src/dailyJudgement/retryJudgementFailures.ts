/**
 * 0:00判定のあとに失敗一覧(judgementFailures)のpendingを古い順にやり直す(problem P-173・8-6g-2)。
 * 成功(例外を投げない)は一覧から消すだけで、投稿の予約は作らない。
 * dailyResultsがpostStatus='pending'で作られれば、既存のxPosting/postingSchedule(毎分実行)が
 * 同じcollectionGroupクエリで自動的に見つけて投稿ジョブを作る(通常の0:00判定と全く同じ経路)。
 * 失敗が続く場合はattemptsを増やし、やり直しの3回目の失敗(attempts=4)でstatusをneeds_attentionに
 * して以後やり直さない。
 *
 * roundId(呼出側が必ず指定する「今回の0:00判定の回」の識別子。dailyJudgementSchedule.tsが
 * Schedulerの予定時刻だけから直接決め、runDailyJudgementsの成否には依存しない)を使って、
 * 同じ回での重複やり直しを2か所で防ぐ(8-6g-2・problem P-173のレビューで判明):
 *   (1) 対象日(date)がroundIdと同じ項目は、今回の0:00で記録したばかりの失敗なので今回はやり直さない
 *       (requirements 3-3「次の0:00の判定でその日をもう一度判定する」)
 *   (2) lastRetryRoundIdがroundIdと同じ項目は、この回で既にやり直し済みなので今回は再度やり直さない
 *       (dailyStudyJudgementはretryCount:3。Cloud Schedulerが同じ回を呼び直すとthis関数も複数回
 *       呼ばれるが、1項目につき1回の回では1回しかやり直さない)
 */
import {
  type Firestore,
  type QueryDocumentSnapshot,
} from 'firebase-admin/firestore';

import { isValidDateKey } from '../../../shared/date';
import { AccountWriteBlockedError } from '../account/accountWriteGuard';
import { JudgementHistoryReadError } from './historyReader';
import { initializeHistory, InitializeHistoryError } from './initializeHistory';
import { judgeUserDay, type JudgeUserDayResult } from './judgeUserDay';
import { markJudgementFailureNeedsAttention, recordJudgementFailure } from './judgementFailureStore';

const DEFAULT_PAGE_SIZE = 100;
const MAX_UID_LENGTH = 128;
// attempts=1は最初の0:00判定そのものの失敗(8-6g-1。やり直しではない)。
// やり直し1・2・3回目の失敗でattemptsが2・3・4と増え、やり直しの3回目の失敗(attempts=4)で
// needs_attentionにする(requirements 3-3「やり直しは最大3回(最初の失敗の次の0:00から3日分の
// 0:00。最初の判定と合わせて最大4回判定する)」。2026-11-18 ユーザー明確化によりattempts=4に決定)。
const NEEDS_ATTENTION_THRESHOLD = 4;

export type RetryJudgementFailuresSummary = {
  processed: number;
  resolved: number;
  failed: number;
  needsAttention: number;
};

export type RetryJudgementFailuresDeps = {
  db: Firestore;
  pageSize?: number;
  initializeHistory?: typeof initializeHistory;
  judgeUserDay?: typeof judgeUserDay;
  /**
   * 今回の0:00判定の回を一意に表す識別子。呼出側(dailyJudgementSchedule.ts)が
   * Schedulerの予定時刻(event.scheduleTime)だけから直接決める。通常はJSTの対象日
   * (YYYY-MM-DD)と同じ値だが、対象日を計算できない極めて例外的な場合でもなんらかの
   * 一意な文字列が渡される前提(必須)。用途は上のファイル先頭コメントの(1)(2)。
   */
  roundId: string;
};

function positiveInteger(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError('Invalid judgement failure retry processing configuration');
  }
  return value;
}

function requireRoundId(value: string): string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 512) {
    throw new RangeError('Invalid judgement failure retry round id');
  }
  return value;
}

function isDocumentId(value: unknown): value is string {
  return typeof value === 'string'
    && value.trim().length > 0
    && !value.includes('/')
    && value !== '.'
    && value !== '..'
    && !/^__.*__$/.test(value)
    && Buffer.from(value, 'utf8').toString('utf8') === value;
}

function hasOwn(value: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

type FailureTarget = { uid: string; date: string; lastRetryRoundId?: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 壊れた記録は判定し直さず、そのまま残す(手動調査に委ねる)。 */
function decodeFailureTarget(snapshot: QueryDocumentSnapshot): FailureTarget | null {
  const data: unknown = snapshot.data();
  if (!isRecord(data)) return null;
  const { uid, date, lastRetryRoundId } = data;
  if (
    !isDocumentId(uid) || uid.length > MAX_UID_LENGTH
    || typeof date !== 'string' || !isValidDateKey(date)
    || snapshot.id !== `${uid}_${date}`
  ) {
    return null;
  }
  return {
    uid,
    date,
    lastRetryRoundId: typeof lastRetryRoundId === 'string' ? lastRetryRoundId : undefined,
  };
}

/**
 * runDailyJudgementsのprocessUserと同じ分岐(初期化が未済なら先に行う)を、
 * 一覧からのuid・dateだけを起点に再現する。既存のpage snapshot前提のprocessUserは変更しない。
 */
async function judgeUserForDate(
  uid: string,
  targetDateKey: string,
  deps: { db: Firestore; initialize: typeof initializeHistory; judge: typeof judgeUserDay },
): Promise<JudgeUserDayResult> {
  const { db, initialize, judge } = deps;
  const userRef = db.doc(`users/${uid}`);
  const snapshot = await userRef.get();
  if (snapshot.exists) {
    const data = snapshot.data() ?? {};
    if (
      data.deletionInProgress !== true
      && !hasOwn(data, 'judgementHistoryStartedAt')
      && !hasOwn(data, 'judgementRevisions')
    ) {
      try {
        await initialize(db, uid);
      } catch (error: unknown) {
        if (error instanceof AccountWriteBlockedError) {
          return { status: error.reason === 'missing' ? 'noAccount' : 'deleting' };
        }
        throw error;
      }
    }
  }
  // snapshotが存在しない場合もjudgeUserDay内部のreadJudgementHistoryがnoAccountとして
  // 安全に扱う(例外にしない)。ここでは個別に分岐しない。
  return judge(uid, targetDateKey, { db });
}

/**
 * judgementFailuresのstatus=pendingを対象日の古い順にやり直す。
 * 成功(例外を投げない)したら一覧から消す。失敗したらrecordJudgementFailureでattemptsを増やし、
 * やり直しの3回目の失敗(attempts=4)でneeds_attentionにして以後のやり直し対象から外す。
 */
export async function retryJudgementFailures(
  deps: RetryJudgementFailuresDeps,
): Promise<RetryJudgementFailuresSummary> {
  const { db } = deps;
  const limit = positiveInteger(deps.pageSize, DEFAULT_PAGE_SIZE);
  const initialize = deps.initializeHistory ?? initializeHistory;
  const judge = deps.judgeUserDay ?? judgeUserDay;
  const roundId = requireRoundId(deps.roundId);
  const summary: RetryJudgementFailuresSummary = {
    processed: 0, resolved: 0, failed: 0, needsAttention: 0,
  };

  // 単一の等価フィルタだけにし、追加の複合indexを必要としない。並び替えは取得後にメモリ内で行う
  // (失敗一覧は例外的な件数にとどまる想定で、1回の判定で一括取得できる上限をlimitで設ける)。
  const page = await db.collection('judgementFailures')
    .where('status', '==', 'pending')
    .limit(limit)
    .get();

  const items = page.docs
    .map((snapshot) => {
      const target = decodeFailureTarget(snapshot);
      return target === null ? null : { snapshot, target };
    })
    .filter((item): item is { snapshot: QueryDocumentSnapshot; target: FailureTarget } => item !== null)
    // 今回の0:00で記録したばかりの失敗(対象日=roundId)は今回はやり直さない。
    // この対象日の失敗は必ず「今回の0:00判定」だけが記録できるため、ここで除いても
    // 過去の積み残し(古いbacklog)を取りこぼすことはない。
    .filter((item) => item.target.date !== roundId)
    // この回(roundId)で既にやり直し済みの項目は、今回は再度やり直さない(次の回まで待つ)。
    // dailyStudyJudgementはretryCount:3のため、Cloud Schedulerが同じ回を呼び直すと
    // この関数自体も複数回呼ばれる。1項目につき1回の回では1回しかやり直さないためのガード。
    .filter((item) => item.target.lastRetryRoundId !== roundId)
    // 古い順(対象日が古いものを先に判定する)。同じ日は文書IDで安定させる。
    .sort((a, b) => {
      if (a.target.date !== b.target.date) return a.target.date < b.target.date ? -1 : 1;
      if (a.snapshot.id === b.snapshot.id) return 0;
      return a.snapshot.id < b.snapshot.id ? -1 : 1;
    });

  for (const { snapshot, target } of items) {
    summary.processed += 1;
    try {
      await judgeUserForDate(target.uid, target.date, { db, initialize, judge });
      await snapshot.ref.delete();
      summary.resolved += 1;
    } catch (error: unknown) {
      summary.failed += 1;
      const reason = error instanceof JudgementHistoryReadError
        || error instanceof InitializeHistoryError
        ? 'history_error'
        : 'other_error';
      try {
        const attempts = await recordJudgementFailure(db, target.uid, target.date, reason, roundId);
        if (attempts >= NEEDS_ATTENTION_THRESHOLD) {
          await markJudgementFailureNeedsAttention(db, target.uid, target.date);
          summary.needsAttention += 1;
        }
      } catch {
        // 失敗一覧への保存に失敗しても、残りの対象の処理は止めない。
      }
    }
  }
  return summary;
}
