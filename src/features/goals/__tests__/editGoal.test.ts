import { addDays, REST_SCHEDULE_MAX_ENTRIES, type DateKey, type RestSchedule, type Weekday } from '@shared/index';
import { buildGoalEditPatch, createGoalEditDraft, validateGoalEditDraft, saveGoalEdit } from '../editGoal';
import type { GoalDocument } from '../types';

const now = Date.parse('2026-10-14T23:59:59+09:00');
const goal: GoalDocument = {
  type: 'exam', university: '大学', targetDeviation: 60.1, currentDeviation: 50.1, subjectCount: 3,
  estimatedHours: { status: 'ok', lowerHours: 900, upperHours: 1500 }, targetHours: 1000,
  examDate: '2027-02-25', startDate: '2026-10-01', status: 'active', createdAt: 1,
  minDailyMinutes: 60, goalDailyMinutes: 120,
};

describe('6-2a numeric goal edit', () => {
  it('prefills all current values and builds only the numeric patch, without changing the estimate/identity', () => {
    const draft = createGoalEditDraft(goal, now);
    expect(draft).toEqual({ targetHoursText: '1000', examDate: '2027-02-25', minDailyMinutes: 60,
      goalDailyMinutes: 120, targetDeviationText: '60.1', currentDeviationText: '50.1', subjectCount: 3,
      restWeekdays: [] });
    expect(buildGoalEditPatch('exam', { ...draft, targetDeviationText: '70.1', subjectCount: 8 }, now)).toEqual({
      targetHours: 1000, examDate: '2027-02-25', minDailyMinutes: 60, goalDailyMinutes: 120,
      targetDeviation: 70.1, currentDeviation: 50.1, subjectCount: 8,
    });
    expect(goal.estimatedHours).toEqual({ status: 'ok', lowerHours: 900, upperHours: 1500 });
  });

  it.each(['', '0', '20001', '1.5', 'NaN', 'Infinity'])('rejects target hours %s before writing', async (targetHoursText) => {
    const update = jest.fn();
    await expect(saveGoalEdit({ update }, { uid: 'owner', goalId: 'goal', type: 'exam',
      draft: { ...createGoalEditDraft(goal, now), targetHoursText }, now })).rejects.toThrow();
    expect(update).not.toHaveBeenCalled();
  });

  it.each([1, 20000])('accepts target hours boundary %s', (hours) => {
    expect(buildGoalEditPatch('exam', { ...createGoalEditDraft(goal, now), targetHoursText: String(hours) }, now).targetHours).toBe(hours);
  });

  it.each([25, 80, 60.1, 64.1, 35.1])('accepts deviation %s', (deviation) => {
    expect(buildGoalEditPatch('exam', { ...createGoalEditDraft(goal, now), targetDeviationText: String(deviation) }, now).targetDeviation).toBe(deviation);
  });

  it.each(['24.9', '80.1', '50.15', 'NaN', ''])('rejects deviation %s', (value) => {
    expect(validateGoalEditDraft('exam', { ...createGoalEditDraft(goal, now), currentDeviationText: value }, now).currentDeviation).not.toBeNull();
  });

  it.each([0, 9, 1.5, NaN])('rejects subject count %s', (subjectCount) => {
    expect(() => buildGoalEditPatch('exam', { ...createGoalEditDraft(goal, now), subjectCount }, now)).toThrow();
  });

  it.each([0, 15, 970, NaN])('rejects daily minutes %s', (minDailyMinutes) => {
    expect(() => buildGoalEditPatch('exam', { ...createGoalEditDraft(goal, now), minDailyMinutes }, now)).toThrow();
  });

  it('rejects effort below minimum, today, invalid dates and rechecks midnight JST at save', () => {
    const draft = createGoalEditDraft(goal, now);
    expect(() => buildGoalEditPatch('exam', { ...draft, goalDailyMinutes: 50 }, now)).toThrow();
    for (const examDate of ['2026-10-14', '2027-02-29', '2026-13-01']) {
      expect(() => buildGoalEditPatch('exam', { ...draft, examDate: examDate as DateKey }, now)).toThrow();
    }
    expect(buildGoalEditPatch('exam', { ...draft, examDate: '2026-10-15' }, now).examDate).toBe('2026-10-15');
    expect(() => buildGoalEditPatch('exam', { ...draft, examDate: '2026-10-15' }, now + 1000)).toThrow();
  });

  it('cert patch excludes exam fields even if supplied by the caller; one update keeps goal id', async () => {
    const update = jest.fn().mockResolvedValue(undefined);
    const patch = await saveGoalEdit({ update }, { uid: 'owner', goalId: 'original', type: 'cert', draft: createGoalEditDraft(goal, now), now });
    expect(patch).toEqual({ targetHours: 1000, examDate: '2027-02-25', minDailyMinutes: 60, goalDailyMinutes: 120 });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith('owner', 'original', patch);
  });

  it('propagates communication errors without modifying draft and blocks missing identity', async () => {
    const draft = createGoalEditDraft(goal, now);
    const copy = { ...draft };
    const update = jest.fn().mockRejectedValue(new Error('offline'));
    await expect(saveGoalEdit({ update }, { uid: 'owner', goalId: 'original', type: 'exam', draft, now })).rejects.toThrow('offline');
    expect(draft).toEqual(copy);
    await expect(saveGoalEdit({ update }, { uid: '', goalId: 'original', type: 'exam', draft, now })).rejects.toThrow();
    expect(update).toHaveBeenCalledTimes(1);
  });
});


describe('edit patch wrong types and boundary daily values', () => {
  it.each([10, 960])('accepts daily boundary %s', (minutes) => {
    expect(buildGoalEditPatch('exam', { ...createGoalEditDraft(goal, now), minDailyMinutes: minutes,
      goalDailyMinutes: minutes }, now).minDailyMinutes).toBe(minutes);
  });
  it.each(['60', null, undefined, Infinity])('rejects wrong daily minute value %s', (value) => {
    expect(() => buildGoalEditPatch('exam', { ...createGoalEditDraft(goal, now), minDailyMinutes: value as number }, now)).toThrow();
  });
});

// 9-3e: 休みの曜日(restWeekdays)の数値変更への反映。requirements 11「9-3 の詳しい仕様」
describe('9-3e numeric goal edit with rest weekdays', () => {
  it('goal.restSchedule が明日からの休みを含む場合、createGoalEditDraft がその値をプリフィルする', () => {
    const goalWithRest: GoalDocument = { ...goal, restSchedule: [{ from: '2026-10-15', weekdays: [0, 6] }] };
    expect(createGoalEditDraft(goalWithRest, now).restWeekdays).toEqual([0, 6]);
  });

  it('休みの曜日が変わっていなければ restSchedule を patch に含めない', () => {
    const draft = createGoalEditDraft(goal, now); // restWeekdays: []
    const patch = buildGoalEditPatch('exam', draft, now, undefined);
    expect(patch).not.toHaveProperty('restSchedule');
  });

  it('休みなしから選ぶと、翌日からの1件を restSchedule に追加する(明日から)', () => {
    const draft = { ...createGoalEditDraft(goal, now), restWeekdays: [0, 6] as const };
    const patch = buildGoalEditPatch('exam', draft, now, undefined);
    expect(patch.restSchedule).toEqual([{ from: '2026-10-15', weekdays: [0, 6] }]);
  });

  it('同じ日のうちに2回目の変更をすると、末尾の記録を置き換える(過去の記録は変えない)', () => {
    const current: RestSchedule = [
      { from: '2026-09-01', weekdays: [1] },
      { from: '2026-10-15', weekdays: [0, 6] },
    ];
    const draft = { ...createGoalEditDraft(goal, now), restWeekdays: [2] as const };
    const patch = buildGoalEditPatch('exam', draft, now, current);
    expect(patch.restSchedule).toEqual([
      { from: '2026-09-01', weekdays: [1] },
      { from: '2026-10-15', weekdays: [2] },
    ]);
  });

  it('休みの曜日が不正なら RangeError', () => {
    const draft = { ...createGoalEditDraft(goal, now), restWeekdays: [7] as unknown as readonly Weekday[] };
    expect(() => buildGoalEditPatch('exam', draft, now, undefined)).toThrow(RangeError);
  });

  it('追記の結果が上限(REST_SCHEDULE_MAX_ENTRIES)を超えるなら保存しない(分かるエラー)', () => {
    let from = '2010-01-01' as DateKey;
    const full: RestSchedule = Array.from({ length: REST_SCHEDULE_MAX_ENTRIES }, (_, index) => {
      const entry = { from, weekdays: index % 2 === 0 ? [0 as const] : [1 as const] };
      from = addDays(from, 1);
      return entry;
    });
    const draft = { ...createGoalEditDraft(goal, now), restWeekdays: [3] as const };
    expect(() => buildGoalEditPatch('exam', draft, now, full)).toThrow(RangeError);
  });

  it('saveGoalEdit が currentRestSchedule を使って計算した patch を書き込む', async () => {
    const update = jest.fn().mockResolvedValue(undefined);
    const draft = { ...createGoalEditDraft(goal, now), restWeekdays: [5] as const };
    const patch = await saveGoalEdit({ update }, {
      uid: 'owner', goalId: 'original', type: 'exam', draft, now, currentRestSchedule: undefined,
    });
    expect(patch.restSchedule).toEqual([{ from: '2026-10-15', weekdays: [5] }]);
    expect(update).toHaveBeenCalledWith('owner', 'original', patch);
  });
});

// 9-3g: 目標の restSchedule が不正な値でもポップアップが落ちないようにする(9-3e の申し送り)。
// requirements 11「9-3 の詳しい仕様」
describe('9-3g invalid restSchedule does not crash the edit popup', () => {
  const invalidRestSchedule = [{ from: '2026-10-15', weekdays: [7] }] as unknown as RestSchedule;

  it('createGoalEditDraft は不正な restSchedule を休みなし([])として開く', () => {
    const goalWithInvalidRest: GoalDocument = { ...goal, restSchedule: invalidRestSchedule };
    expect(createGoalEditDraft(goalWithInvalidRest, now).restWeekdays).toEqual([]);
  });

  it('不正な restSchedule のまま曜日を変えなければ保存できる(restSchedule は書かない)', () => {
    const draft = createGoalEditDraft({ ...goal, restSchedule: invalidRestSchedule }, now); // restWeekdays: []
    const patch = buildGoalEditPatch('exam', draft, now, invalidRestSchedule);
    expect(patch).not.toHaveProperty('restSchedule');
  });

  it('不正な restSchedule のまま曜日を変えると、分かるエラーで保存できない', () => {
    const draft = { ...createGoalEditDraft({ ...goal, restSchedule: invalidRestSchedule }, now), restWeekdays: [0] as const };
    expect(() => buildGoalEditPatch('exam', draft, now, invalidRestSchedule)).toThrow(RangeError);
  });
});
