// 9-3c: 休みの曜日(restSchedule)のルール(firestore.rules)を Emulator 上で確認する。
// (1) 目標の新規作成での restSchedule の検査
// (2) 目標数値の変更での restSchedule の変更(翌日からの追加・置き換え)の検査
// (3) 判定の履歴(作成・数値変更・置換)の goal の記録が、restSchedule の有無で5/6項目になることの検査
// 古い版(restSchedule を書かない)の書き込みが今どおり通ることは、既存の
// saveGoal/editGoal/editGoalHistory/goalHistory/replaceGoal/replacementGoalHistory の各テストが
// このタスクでの変更後も全て green であることで確認している(このファイルでは重複させない)。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { initializeTestEnvironment, assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import {
  Timestamp, deleteField, doc, getDoc, serverTimestamp, setDoc, setLogLevel, updateDoc, writeBatch,
} from 'firebase/firestore';

import { addDays, toJstDateKey } from '@shared/index';

const uid = 'rest-schedule-owner';
let env: RulesTestEnvironment;

const today = () => toJstDateKey(Date.now());
const tomorrow = () => addDays(today(), 1);

const baseCertGoal = (overrides: Record<string, unknown> = {}) => ({
  type: 'cert', certId: 'other', certOtherName: '資格', estimatedHours: null,
  targetHours: 1000, examDate: addDays(today(), 30), startDate: today(), status: 'active',
  createdAt: 1, minDailyMinutes: 60, goalDailyMinutes: 120,
  ...overrides,
});

beforeAll(async () => {
  setLogLevel('error');
  env = await initializeTestEnvironment({
    projectId: `demo-gokaku-rest-schedule-${process.pid}-${Date.now()}`,
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8') },
  });
});
afterEach(async () => { await env.clearFirestore(); });
afterAll(async () => {
  if (env) {
    try { await env.clearFirestore(); } finally { await env.cleanup(); }
  }
});

let cachedDb: ReturnType<ReturnType<RulesTestEnvironment['authenticatedContext']>['firestore']> | undefined;
const db = () => {
  if (!cachedDb) {
    cachedDb = env.authenticatedContext(uid).firestore();
  }
  return cachedDb;
};
const userRef = () => doc(db(), 'users', uid);
const goalRef = (id = 'goal') => doc(db(), 'users', uid, 'goals', id);

describe('9-3c restSchedule: 目標の新規作成', () => {
  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', uid), { createdAt: 1 });
    });
  });

  async function createWith(restSchedule?: unknown) {
    const batch = writeBatch(db());
    const data = restSchedule === undefined ? baseCertGoal() : baseCertGoal({ restSchedule });
    batch.set(goalRef(), data);
    batch.update(userRef(), { activeGoalId: 'goal' });
    return batch.commit();
  }

  it('restSchedule を省略すると休みなしで作成できる', async () => {
    await assertSucceeds(createWith(undefined));
    expect((await getDoc(goalRef())).data()).toEqual(baseCertGoal());
  });

  it('restSchedule: [] で作成できる', async () => {
    await assertSucceeds(createWith([]));
    expect((await getDoc(goalRef())).data()?.restSchedule).toEqual([]);
  });

  it('restSchedule: [{ from: 開始日, weekdays }] で作成できる', async () => {
    const schedule = [{ from: today(), weekdays: [0, 6] }];
    await assertSucceeds(createWith(schedule));
    expect((await getDoc(goalRef())).data()?.restSchedule).toEqual(schedule);
  });

  it.each([
    ['from が開始日と異なる', [{ from: tomorrow(), weekdays: [0] }]],
    ['2件ある', [{ from: today(), weekdays: [0] }, { from: tomorrow(), weekdays: [1] }]],
    ['余計なキーがある', [{ from: today(), weekdays: [0], extra: 1 }]],
    ['weekdays が範囲外', [{ from: today(), weekdays: [7] }]],
    ['weekdays が降順(重なり扱い)', [{ from: today(), weekdays: [3, 2] }]],
    ['weekdays が重複', [{ from: today(), weekdays: [2, 2] }]],
    ['weekdays が8個以上', [{ from: today(), weekdays: [0, 1, 2, 3, 4, 5, 6, 6] }]],
    ['リストでない', 'none'],
    ['from が日付文字列でない', [{ from: 20260101, weekdays: [0] }]],
    ['from が実在しない日付', [{ from: '2026-02-30', weekdays: [0] }]],
    ['from が null', [{ from: null, weekdays: [0] }]],
    ['weekdays が null', [{ from: today(), weekdays: null }]],
    ['weekdays がリストでない', [{ from: today(), weekdays: '0' }]],
    ['weekdays の要素が文字列', [{ from: today(), weekdays: ['0'] }]],
    ['weekdays の要素が小数', [{ from: today(), weekdays: [0.5] }]],
    ['weekdays の要素が null', [{ from: today(), weekdays: [null] }]],
  ])('%s は拒否される', async (_label, restSchedule) => {
    await assertFails(createWith(restSchedule));
    expect((await getDoc(goalRef())).exists()).toBe(false);
  });
});

describe('9-3c restSchedule: 目標数値の変更', () => {
  const pastEntry = { from: addDays(today(), -10), weekdays: [1] };

  beforeEach(async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', uid), { activeGoalId: 'goal', createdAt: 1 });
    });
  });

  async function seedGoal(restSchedule?: unknown) {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(
        doc(ctx.firestore(), 'users', uid, 'goals', 'goal'),
        restSchedule === undefined ? baseCertGoal() : baseCertGoal({ restSchedule }),
      );
    });
  }

  it('休みなしから、翌日からの休みを1件足せる', async () => {
    await seedGoal(undefined);
    const added = { from: tomorrow(), weekdays: [0, 6] };
    await assertSucceeds(updateDoc(goalRef(), { restSchedule: [added] }));
    expect((await getDoc(goalRef())).data()?.restSchedule).toEqual([added]);
  });

  it('既存の過去の記録を保ったまま、翌日からの変更を1件足せる', async () => {
    await seedGoal([pastEntry]);
    const added = { from: tomorrow(), weekdays: [2] };
    await assertSucceeds(updateDoc(goalRef(), { restSchedule: [pastEntry, added] }));
    expect((await getDoc(goalRef())).data()?.restSchedule).toEqual([pastEntry, added]);
  });

  it('目標数値の変更と同時に restSchedule を足せる', async () => {
    await seedGoal(undefined);
    const added = { from: tomorrow(), weekdays: [3] };
    await assertSucceeds(updateDoc(goalRef(), { targetHours: 2000, restSchedule: [added] }));
    const after = (await getDoc(goalRef())).data();
    expect(after?.targetHours).toBe(2000);
    expect(after?.restSchedule).toEqual([added]);
  });

  it('最後の記録の from がすでに翌日なら、その1件を置き換えられる(同じ日の2回目の変更)', async () => {
    const tomorrowEntry = { from: tomorrow(), weekdays: [2] };
    await seedGoal([pastEntry, tomorrowEntry]);
    const replaced = { from: tomorrow(), weekdays: [3, 4] };
    await assertSucceeds(updateDoc(goalRef(), { restSchedule: [pastEntry, replaced] }));
    expect((await getDoc(goalRef())).data()?.restSchedule).toEqual([pastEntry, replaced]);
  });

  it('from が今日(過去扱い)だと拒否される', async () => {
    await seedGoal(undefined);
    await assertFails(updateDoc(goalRef(), { restSchedule: [{ from: today(), weekdays: [0] }] }));
    expect((await getDoc(goalRef())).data()?.restSchedule).toBeUndefined();
  });

  it('from が過去の日付だと拒否される', async () => {
    await seedGoal(undefined);
    await assertFails(updateDoc(goalRef(), {
      restSchedule: [{ from: addDays(today(), -1), weekdays: [0] }],
    }));
  });

  it('先頭の過去の記録を書き換えようとすると拒否される', async () => {
    await seedGoal([pastEntry]);
    const added = { from: tomorrow(), weekdays: [0] };
    await assertFails(updateDoc(goalRef(), {
      restSchedule: [{ ...pastEntry, weekdays: [5] }, added],
    }));
    expect((await getDoc(goalRef())).data()?.restSchedule).toEqual([pastEntry]);
  });

  it('既存の記録を削除しようとすると拒否される', async () => {
    const tomorrowEntry = { from: tomorrow(), weekdays: [2] };
    await seedGoal([pastEntry, tomorrowEntry]);
    await assertFails(updateDoc(goalRef(), { restSchedule: [tomorrowEntry] }));
    expect((await getDoc(goalRef())).data()?.restSchedule).toEqual([pastEntry, tomorrowEntry]);
  });

  it('restSchedule フィールドそのものを削除しようとすると拒否される', async () => {
    await seedGoal([pastEntry]);
    await assertFails(updateDoc(goalRef(), { restSchedule: deleteField() }));
    expect((await getDoc(goalRef())).data()?.restSchedule).toEqual([pastEntry]);
  });

  it('weekdays が降順(重なり扱い)だと拒否される', async () => {
    await seedGoal(undefined);
    await assertFails(updateDoc(goalRef(), {
      restSchedule: [{ from: tomorrow(), weekdays: [3, 2] }],
    }));
  });

  it('weekdays が8個以上だと拒否される', async () => {
    await seedGoal(undefined);
    await assertFails(updateDoc(goalRef(), {
      restSchedule: [{ from: tomorrow(), weekdays: [0, 1, 2, 3, 4, 5, 6, 6] }],
    }));
  });

  it('余計なキーを持つ記録は拒否される', async () => {
    await seedGoal(undefined);
    await assertFails(updateDoc(goalRef(), {
      restSchedule: [{ from: tomorrow(), weekdays: [0], extra: 1 }],
    }));
  });

  it.each([
    ['from が null', { from: null, weekdays: [0] }],
    ['from が日付文字列でない', { from: 20260101, weekdays: [0] }],
    ['weekdays が null', { from: tomorrow(), weekdays: null }],
    ['weekdays がリストでない', { from: tomorrow(), weekdays: '0' }],
    ['weekdays の要素が文字列', { from: tomorrow(), weekdays: ['0'] }],
    ['weekdays の要素が小数', { from: tomorrow(), weekdays: [0.5] }],
    ['weekdays の要素が null', { from: tomorrow(), weekdays: [null] }],
  ])('追加する記録の%sは拒否される', async (_label, added) => {
    await seedGoal(undefined);
    await assertFails(updateDoc(goalRef(), { restSchedule: [added] }));
    expect((await getDoc(goalRef())).data()?.restSchedule).toBeUndefined();
  });

  it('499件から500件への追加は許される(上限ちょうど)', async () => {
    const before = Array.from({ length: 499 }, () => ({ from: '2020-01-01', weekdays: [] }));
    await seedGoal(before);
    const added = { from: tomorrow(), weekdays: [0] };
    await assertSucceeds(updateDoc(goalRef(), { restSchedule: [...before, added] }));
    expect((await getDoc(goalRef())).data()?.restSchedule).toHaveLength(500);
  });

  it('500件から501件への追加は上限を超えるため拒否される', async () => {
    const before = Array.from({ length: 500 }, () => ({ from: '2020-01-01', weekdays: [] }));
    await seedGoal(before);
    const added = { from: tomorrow(), weekdays: [0] };
    await assertFails(updateDoc(goalRef(), { restSchedule: [...before, added] }));
    expect((await getDoc(goalRef())).data()?.restSchedule).toHaveLength(500);
  });
});

describe('9-3c restSchedule: 判定の履歴(goal の記録)の5/6項目', () => {
  const revisions = { goal: 1, settings: 2, xLink: 3, subscription: 4 };
  const metadata = () => ({
    judgementHistoryStartedAt: Timestamp.fromMillis(Date.now() - 1000),
    judgementRevisions: { ...revisions },
  });
  const projection = (
    goalId: string,
    goal: Record<string, unknown>,
  ) => (
    'restSchedule' in goal
      ? {
        goalId, startDate: goal.startDate, examDate: goal.examDate,
        minDailyMinutes: goal.minDailyMinutes, goalDailyMinutes: goal.goalDailyMinutes,
        restSchedule: goal.restSchedule,
      }
      : {
        goalId, startDate: goal.startDate, examDate: goal.examDate,
        minDailyMinutes: goal.minDailyMinutes, goalDailyMinutes: goal.goalDailyMinutes,
      }
  );
  const historyRef = (id = '2') => doc(db(), 'users', uid, 'judgementHistory', 'goal', 'entries', id);

  it('作成: restSchedule がある目標は6項目の記録になる', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', uid), metadata());
    });
    const goal = baseCertGoal({ restSchedule: [{ from: today(), weekdays: [0] }] });
    const ok = writeBatch(db());
    ok.set(goalRef('new-goal'), goal);
    ok.update(userRef(), { activeGoalId: 'new-goal', judgementRevisions: { ...revisions, goal: 2 } });
    ok.set(historyRef(), {
      schemaVersion: 1, revision: 2, committedAt: serverTimestamp(),
      before: null, after: projection('new-goal', goal),
    });
    await assertSucceeds(ok.commit());
    expect((await getDoc(historyRef())).data()?.after).toEqual(projection('new-goal', goal));
  });

  it('作成: restSchedule がある目標の記録を5項目(restSchedule 抜き)で書こうとすると拒否される', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', uid), metadata());
    });
    const goal = baseCertGoal({ restSchedule: [{ from: today(), weekdays: [0] }] });
    const fiveFields = {
      goalId: 'new-goal-2', startDate: goal.startDate, examDate: goal.examDate,
      minDailyMinutes: goal.minDailyMinutes, goalDailyMinutes: goal.goalDailyMinutes,
    };
    const bad = writeBatch(db());
    bad.set(goalRef('new-goal-2'), goal);
    bad.update(userRef(), { activeGoalId: 'new-goal-2', judgementRevisions: { ...revisions, goal: 2 } });
    bad.set(historyRef(), {
      schemaVersion: 1, revision: 2, committedAt: serverTimestamp(),
      before: null, after: fiveFields,
    });
    await assertFails(bad.commit());
    expect((await getDoc(goalRef('new-goal-2'))).exists()).toBe(false);
  });

  it('作成: restSchedule がない目標は、記録に restSchedule を足すと拒否される', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', uid), metadata());
    });
    const goal = baseCertGoal();
    const bad = writeBatch(db());
    bad.set(goalRef('legacy-goal'), goal);
    bad.update(userRef(), { activeGoalId: 'legacy-goal', judgementRevisions: { ...revisions, goal: 2 } });
    bad.set(historyRef(), {
      schemaVersion: 1, revision: 2, committedAt: serverTimestamp(),
      before: null, after: { ...projection('legacy-goal', goal), restSchedule: [] },
    });
    await assertFails(bad.commit());
  });

  it('数値変更: restSchedule の追加前後を6項目で記録できる', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const dbA = ctx.firestore();
      await setDoc(doc(dbA, 'users', uid), { activeGoalId: 'goal', ...metadata() });
      await setDoc(doc(dbA, 'users', uid, 'goals', 'goal'), baseCertGoal({ restSchedule: [] }));
    });
    const before = (await getDoc(goalRef())).data() as Record<string, unknown>;
    const added = { from: tomorrow(), weekdays: [0] };
    const after = { ...before, restSchedule: [added] };
    const ok = writeBatch(db());
    ok.update(goalRef(), { restSchedule: [added] });
    ok.update(userRef(), { judgementRevisions: { ...revisions, goal: 2 } });
    ok.set(historyRef(), {
      schemaVersion: 1, revision: 2, committedAt: serverTimestamp(),
      before: projection('goal', before), after: projection('goal', after),
    });
    await assertSucceeds(ok.commit());
    expect((await getDoc(goalRef())).data()?.restSchedule).toEqual([added]);
    expect((await getDoc(historyRef())).data()).toEqual({
      schemaVersion: 1, revision: 2, committedAt: expect.any(Timestamp),
      before: projection('goal', before), after: projection('goal', after),
    });
  });

  it('置換: 旧目標(restSchedule あり)は6項目、新目標(休みなしから)は5項目で記録できる', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      const dbA = ctx.firestore();
      await setDoc(doc(dbA, 'users', uid), { activeGoalId: 'goal', ...metadata() });
      await setDoc(
        doc(dbA, 'users', uid, 'goals', 'goal'),
        baseCertGoal({ restSchedule: [{ from: addDays(today(), -5), weekdays: [0] }] }),
      );
    });
    const oldGoal = (await getDoc(goalRef())).data() as Record<string, unknown>;
    const newGoal = baseCertGoal({ startDate: today(), createdAt: 2 });
    const ok = writeBatch(db());
    ok.update(goalRef(), { status: 'replaced' });
    ok.set(goalRef('new'), newGoal);
    ok.update(userRef(), { activeGoalId: 'new', judgementRevisions: { ...revisions, goal: 2 } });
    ok.set(historyRef(), {
      schemaVersion: 1, revision: 2, committedAt: serverTimestamp(),
      before: projection('goal', oldGoal), after: projection('new', newGoal),
    });
    await assertSucceeds(ok.commit());
    expect((await getDoc(historyRef())).data()).toEqual({
      schemaVersion: 1, revision: 2, committedAt: expect.any(Timestamp),
      before: projection('goal', oldGoal), after: projection('new', newGoal),
    });
  });
});
