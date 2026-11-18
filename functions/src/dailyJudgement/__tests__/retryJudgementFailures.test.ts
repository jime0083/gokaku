import { randomUUID } from 'node:crypto';

import { deleteApp, initializeApp } from 'firebase-admin/app';
import {
  Timestamp, getFirestore,
  type DocumentReference,
} from 'firebase-admin/firestore';

import { jstStartOfNextDay } from '../../../../shared/date';
import type { JudgementSnapshots } from '../../../../shared/judgementHistory';
import { ensurePostingJob } from '../../xPosting/createPostingJob';
import { judgeUserDay } from '../judgeUserDay';
import { retryJudgementFailures } from '../retryJudgementFailures';

/**
 * 8-6g-2(problem P-173): 失敗一覧(judgementFailures)のpendingを古い順にやり直す。
 * mainが新規Emulatorでこのsuiteだけを実行する。全データ削除は禁止。
 */
if (
  process.env.GCLOUD_PROJECT !== 'demo-gokaku'
  || !/^(127\.0\.0\.1|localhost):[0-9]+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '')
) {
  throw new Error('retryJudgementFailures tests require local demo-gokaku Firestore Emulator');
}
const app = initializeApp({ projectId: 'demo-gokaku' }, `retry-judgement-${randomUUID()}`);
const db = getFirestore(app);
// 目標の開始日(未達成でも投稿しない日)。同月のN/M計算用にもう1日分の確定結果として使う。
const earlierDate = '2026-10-05';
// やり直しの対象日(本来は0:00判定に失敗していた日)。
const date = '2026-10-20';
// やり直しを呼ぶ「回」の識別子(通常はその回の対象日と同じ値)。テストで対象日と混同しないよう、
// 失敗の対象日とは異なる値を使う(8-6g-2・problem P-173)。
const retryRoundId = 'retry-round-2026-10-21';
const cutoff = jstStartOfNextDay(date);
const minute = 60_000;
const day = 24 * 60 * minute;
const baseline = Timestamp.fromMillis(cutoff - 40 * day);
const streams = ['goal', 'settings', 'xLink', 'subscription'] as const;
const revisions = { goal: 1, settings: 1, xLink: 1, subscription: 1 };
const goal = {
  goalId: 'retry-goal', startDate: earlierDate, examDate: '2026-12-01',
  minDailyMinutes: 60, goalDailyMinutes: 120,
};

let owned: DocumentReference[] = [];
let prefix = '';
beforeEach(() => { owned = []; prefix = `retry-judgement-${randomUUID()}`; });
afterEach(async () => {
  jest.restoreAllMocks();
  const cleanup = await Promise.allSettled([
    ...owned.map((ref) => db.recursiveDelete(ref)),
    // judgementFailuresはusers配下ではないため別途消す(P-173と同じ後片付け)。
    // 失敗したやり直し(8-6g-2の回のガードテスト)はdate以外にearlierDateでも作るため、
    // 両方消す(そのままだと次のテストのpendingクエリに残ってしまう)。
    ...owned.map((ref) => failureRef(ref, date).delete()),
    ...owned.map((ref) => failureRef(ref, earlierDate).delete()),
  ]);
  if (cleanup.some((result) => result.status === 'rejected')) {
    throw new Error('Owned retry judgement fixtures could not be cleaned');
  }
});
afterAll(async () => {
  try { await db.terminate(); } finally { await deleteApp(app); }
});

function own(label: string): DocumentReference {
  const ref = db.doc(`users/${prefix}-${label}`);
  owned.push(ref);
  return ref;
}
function history(ref: DocumentReference, stream: typeof streams[number]) {
  return ref.collection('judgementHistory').doc(stream).collection('entries');
}
async function user(label: string): Promise<DocumentReference> {
  const ref = own(label);
  const snapshots: JudgementSnapshots = {
    goal, settings: { xPostEnabled: true }, xLink: { xLinked: true },
    subscription: { expiresAt: cutoff + 365 * day },
  };
  const batch = db.batch();
  batch.set(ref, {
    // readPostingConsent(ensurePostingJob)はルートのxPostEnabled/xLinkedを
    // 現在のsettings/xLink履歴のafterと照合するため、snapshotsと一致させる。
    activeGoalId: null, xPostEnabled: true, xLinked: true, subscription: null,
    judgementHistoryStartedAt: baseline, judgementRevisions: revisions,
  });
  for (const stream of streams) {
    batch.set(history(ref, stream).doc('1'), {
      schemaVersion: 1, revision: 1, committedAt: baseline,
      before: snapshots[stream], after: snapshots[stream],
    });
  }
  await batch.commit();
  return ref;
}
function result(ref: DocumentReference, targetDate: string) {
  return ref.collection('dailyResults').doc(targetDate);
}
function failureRef(ref: DocumentReference, targetDate: string) {
  return db.doc(`judgementFailures/${ref.id}_${targetDate}`);
}
async function pendingFailure(ref: DocumentReference, targetDate: string, attempts = 1) {
  await failureRef(ref, targetDate).set({
    uid: ref.id, date: targetDate, reason: 'other_error', attempts,
    lastFailedAt: Timestamp.fromMillis(cutoff), status: 'pending',
  });
}

test('完了条件(1): やり直しが成功すると一覧から消え、判定結果が保存される', async () => {
  const ref = await user('success');
  await pendingFailure(ref, date);

  const summary = await retryJudgementFailures({ db, roundId: retryRoundId });
  expect(summary).toEqual({ processed: 1, resolved: 1, failed: 0, needsAttention: 0 });
  expect((await failureRef(ref, date).get()).exists).toBe(false);

  const saved = await result(ref, date).get();
  expect(saved.exists).toBe(true);
  expect(saved.data()).toMatchObject({
    goalId: goal.goalId, studiedMinutes: 0, metMin: false, postStatus: 'pending',
  });
});

test('完了条件(2): やり直しで未達成なら、その日の内容で投稿の予約が1件だけ作られる(二重投稿・二重カウントなし)', async () => {
  const ref = await user('missed');
  // 目標の開始日(同月のもう1日分の確定済み未達成日)。N/Mの基準になる。
  await result(ref, earlierDate).set({
    goalId: goal.goalId, studiedMinutes: 0, metMin: false, metGoal: false,
    postStatus: 'skipped', postSkipReasons: ['start_date'],
  });
  await pendingFailure(ref, date);

  const summary = await retryJudgementFailures({ db, roundId: retryRoundId });
  expect(summary).toEqual({ processed: 1, resolved: 1, failed: 0, needsAttention: 0 });
  expect((await failureRef(ref, date).get()).exists).toBe(false);

  const saved = await result(ref, date).get();
  expect(saved.data()).toMatchObject({ postStatus: 'pending', metMin: false });

  // 遅れて処理される想定(投稿の時刻だけが遅れる)。既存の投稿予約の仕組み(ensurePostingJob)が
  // 遅れて作られたdailyResultを正しく拾い、その日基準でN/Mを数える(「今日」を使わない)。
  const now = (): number => cutoff + 3 * day;
  const first = await ensurePostingJob(ref.id, date, { db, now });
  expect(first).toEqual({ status: 'created' });
  const second = await ensurePostingJob(ref.id, date, { db, now });
  expect(second).toEqual({ status: 'existing' });

  const allJobs = await ref.collection('postJobs').get();
  expect(allJobs.size).toBe(1);
  const job = allJobs.docs[0];
  expect(job.id).toBe(date);
  const post = job.data().post as {
    text: string;
    counts: { monthlyMissedDays: number; totalMissedDays: number };
  };
  expect(post.counts).toEqual({ monthlyMissedDays: 2, totalMissedDays: 2 });
  expect(post.text).toContain('#今月2回目');
  expect(post.text).toContain('#累計2回目');
});

test('完了条件(3): やり直しの3回目の失敗(attempts=4)でneeds_attentionになり、以後やり直さない', async () => {
  const ref = await user('always-fail');
  // 8-6g-1で記録済みの最初の失敗(attempts=1。最初の0:00判定そのものの失敗で、やり直しではない)を模擬する。
  await pendingFailure(ref, date, 1);
  const judge = jest
    .fn<ReturnType<typeof judgeUserDay>, Parameters<typeof judgeUserDay>>()
    .mockRejectedValue(new Error('retry-private-failure'));

  // やり直し1回目の失敗(2日目の0:00)。各回は異なるroundId(別の0:00)を使う。
  const firstRetry = await retryJudgementFailures({ db, judgeUserDay: judge, roundId: 'round-2' });
  expect(firstRetry).toEqual({ processed: 1, resolved: 0, failed: 1, needsAttention: 0 });
  expect((await failureRef(ref, date).get()).data()).toMatchObject({
    attempts: 2, status: 'pending', reason: 'other_error', lastRetryRoundId: 'round-2',
  });

  // やり直し2回目の失敗(3日目の0:00)。
  const secondRetry = await retryJudgementFailures({ db, judgeUserDay: judge, roundId: 'round-3' });
  expect(secondRetry).toEqual({ processed: 1, resolved: 0, failed: 1, needsAttention: 0 });
  expect((await failureRef(ref, date).get()).data()).toMatchObject({
    attempts: 3, status: 'pending', reason: 'other_error', lastRetryRoundId: 'round-3',
  });

  // やり直し3回目の失敗(4日目の0:00)。最初の判定と合わせて計4回目の失敗でneeds_attentionにする。
  const thirdRetry = await retryJudgementFailures({ db, judgeUserDay: judge, roundId: 'round-4' });
  expect(thirdRetry).toEqual({ processed: 1, resolved: 0, failed: 1, needsAttention: 1 });
  expect((await failureRef(ref, date).get()).data()).toMatchObject({
    attempts: 4, status: 'needs_attention', reason: 'other_error', lastRetryRoundId: 'round-4',
  });

  judge.mockClear();
  const fourthRetry = await retryJudgementFailures({ db, judgeUserDay: judge, roundId: 'round-5' });
  // statusがneeds_attentionになったのでpendingクエリに現れず、以後judgeを呼ばない。
  expect(fourthRetry).toEqual({ processed: 0, resolved: 0, failed: 0, needsAttention: 0 });
  expect(judge).not.toHaveBeenCalled();
  expect((await result(ref, date).get()).exists).toBe(false);
  expect(JSON.stringify(await failureRef(ref, date).get().then((snap) => snap.data())))
    .not.toContain('retry-private-failure');
});

test('その回(0:00)に記録したばかりの失敗は、その回にはやり直さない(次の0:00から)', async () => {
  const ref = await user('same-round');
  // 今日の0:00判定(対象日=date)の直後に記録されたばかりの失敗を模擬する。
  await pendingFailure(ref, date, 1);
  const judge = jest.fn(judgeUserDay);

  // 今日の対象日(date)をroundIdにして呼ぶと、記録したばかりの失敗はやり直し対象にならない。
  const sameRound = await retryJudgementFailures({ db, judgeUserDay: judge, roundId: date });
  expect(sameRound).toEqual({ processed: 0, resolved: 0, failed: 0, needsAttention: 0 });
  expect(judge).not.toHaveBeenCalled();
  const stillPending = await failureRef(ref, date).get();
  expect(stillPending.exists).toBe(true);
  expect(stillPending.data()).toMatchObject({ attempts: 1, status: 'pending' });

  // 次の0:00(別のroundId)では、同じ失敗がやり直し対象になる。
  const nextRound = await retryJudgementFailures({ db, judgeUserDay: judge, roundId: retryRoundId });
  expect(nextRound).toEqual({ processed: 1, resolved: 1, failed: 0, needsAttention: 0 });
  expect(judge).toHaveBeenCalledTimes(1);
  expect((await failureRef(ref, date).get()).exists).toBe(false);
});

test('古い順(対象日が古いもの)から判定し直す', async () => {
  const older = await user('older');
  const newer = await user('newer');
  await pendingFailure(newer, date);
  await pendingFailure(older, earlierDate);
  const order: string[] = [];
  const judge = jest
    .fn<ReturnType<typeof judgeUserDay>, Parameters<typeof judgeUserDay>>()
    .mockImplementation(async (uid, targetDate, deps) => {
      order.push(targetDate);
      return judgeUserDay(uid, targetDate, deps);
    });

  const summary = await retryJudgementFailures({ db, judgeUserDay: judge, roundId: retryRoundId });
  expect(summary).toEqual({ processed: 2, resolved: 2, failed: 0, needsAttention: 0 });
  expect(order).toEqual([earlierDate, date]);
});

test('完了条件(a)(c): 同じ回で2回呼んでもやり直しは1回だけ、次の回になれば再びやり直される', async () => {
  const ref = await user('same-round-guard');
  // 前の回からの積み残し(backlogのpending)。対象日はこれから使うroundIdのどれとも異なる。
  await pendingFailure(ref, earlierDate, 1);
  const judge = jest
    .fn<ReturnType<typeof judgeUserDay>, Parameters<typeof judgeUserDay>>()
    .mockRejectedValue(new Error('retry-private-failure'));

  // 1回目(回A)。
  const first = await retryJudgementFailures({ db, judgeUserDay: judge, roundId: date });
  expect(first).toEqual({ processed: 1, resolved: 0, failed: 1, needsAttention: 0 });
  expect(judge).toHaveBeenCalledTimes(1);
  expect((await failureRef(ref, earlierDate).get()).data()).toMatchObject({
    attempts: 2, status: 'pending', lastRetryRoundId: date,
  });

  // Cloud Schedulerの再試行(retryCount:3)で同じ回(roundId=date)のうちに
  // retryJudgementFailuresが再度呼ばれても、この項目は既にこの回でやり直し済みなので
  // 再度やり直さない(attemptsは増えない)。
  judge.mockClear();
  const secondSameRound = await retryJudgementFailures({ db, judgeUserDay: judge, roundId: date });
  expect(secondSameRound).toEqual({ processed: 0, resolved: 0, failed: 0, needsAttention: 0 });
  expect(judge).not.toHaveBeenCalled();
  expect((await failureRef(ref, earlierDate).get()).data()).toMatchObject({ attempts: 2 });

  // 次の回(別のroundId)になれば再びやり直される。
  judge.mockClear();
  const nextRoundId = retryRoundId;
  const thirdNextRound = await retryJudgementFailures({ db, judgeUserDay: judge, roundId: nextRoundId });
  expect(thirdNextRound).toEqual({ processed: 1, resolved: 0, failed: 1, needsAttention: 0 });
  expect(judge).toHaveBeenCalledTimes(1);
  expect((await failureRef(ref, earlierDate).get()).data()).toMatchObject({
    attempts: 3, status: 'pending', lastRetryRoundId: nextRoundId,
  });
});

test('完了条件(b): 対象日が取れない(scheduleTime不正)場合のfallback識別子でも、同じ回の重複やり直しを防ぐ', async () => {
  const ref = await user('fallback-round-guard');
  await pendingFailure(ref, earlierDate, 1);
  const judge = jest
    .fn<ReturnType<typeof judgeUserDay>, Parameters<typeof judgeUserDay>>()
    .mockRejectedValue(new Error('retry-private-failure'));

  // dailyJudgementSchedule.resolveRetryRoundIdがscheduleTimeを解析できないときに作る
  // fallback識別子を模す(有効な日付の形ではない)。
  const fallbackRoundId = 'invalid-schedule-time:not-a-timestamp';

  const first = await retryJudgementFailures({ db, judgeUserDay: judge, roundId: fallbackRoundId });
  expect(first).toEqual({ processed: 1, resolved: 0, failed: 1, needsAttention: 0 });
  expect((await failureRef(ref, earlierDate).get()).data()).toMatchObject({
    attempts: 2, lastRetryRoundId: fallbackRoundId,
  });

  judge.mockClear();
  const second = await retryJudgementFailures({ db, judgeUserDay: judge, roundId: fallbackRoundId });
  expect(second).toEqual({ processed: 0, resolved: 0, failed: 0, needsAttention: 0 });
  expect(judge).not.toHaveBeenCalled();
  expect((await failureRef(ref, earlierDate).get()).data()).toMatchObject({ attempts: 2 });
});
