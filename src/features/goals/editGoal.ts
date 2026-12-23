import {
  addDays, appendRestScheduleChange, isValidRestSchedule, isValidSubjectCount, isValidWeekdays, restWeekdaysOn,
  toJstDateKey, REST_SCHEDULE_MAX_ENTRIES, type DateKey, type RestSchedule, type Weekday,
} from '@shared/index';

import {
  validateDailyMinutes, validateDeviation, validateExamDate, validateGoalNotLessThanMin, validateTargetHours,
} from '../onboarding/validation';
import type { GoalDocument } from './types';

/** Popup-local values. Never written into onboarding storage. */
export type GoalEditDraft = {
  targetHoursText: string;
  examDate: DateKey;
  minDailyMinutes: number;
  goalDailyMinutes: number;
  targetDeviationText: string;
  currentDeviationText: string;
  subjectCount: number;
  /** 休みの曜日(明日から効く値。requirements 11「9-3 の詳しい仕様」) */
  restWeekdays: readonly Weekday[];
};
export type GoalEditPatch = {
  targetHours: number;
  examDate: DateKey;
  minDailyMinutes: number;
  goalDailyMinutes: number;
  targetDeviation?: number;
  currentDeviation?: number;
  subjectCount?: number;
  /** 明日からの休みの曜日が変わったときだけ含む(変わらなければキー自体を持たない) */
  restSchedule?: RestSchedule;
};

/**
 * restWeekdaysOn は restSchedule が不正だと RangeError を投げる。目標の restSchedule が
 * 不正な値であってもポップアップが落ちないよう、不正なときは休みなし([])として扱う
 * (9-3e の申し送り。曜日を変えたときに保存できないことは buildGoalEditPatch 側で扱う)
 */
function safeRestWeekdaysOn(schedule: RestSchedule | undefined, date: DateKey): readonly Weekday[] {
  if (schedule !== undefined && !isValidRestSchedule(schedule)) return [];
  return restWeekdaysOn(schedule, date);
}

/**
 * now を渡すのは、restWeekdays(開いたときの「明日から」の値)を goal.restSchedule から
 * 求めるため(時刻依存のロジックはテストできるよう注入する。CLAUDE.md)
 */
export function createGoalEditDraft(goal: GoalDocument, now: number): GoalEditDraft {
  const tomorrow = addDays(toJstDateKey(now), 1);
  return {
    targetHoursText: String(goal.targetHours), examDate: goal.examDate,
    minDailyMinutes: goal.minDailyMinutes, goalDailyMinutes: goal.goalDailyMinutes,
    targetDeviationText: goal.type === 'exam' ? String(goal.targetDeviation) : '',
    currentDeviationText: goal.type === 'exam' ? String(goal.currentDeviation) : '',
    subjectCount: goal.type === 'exam' ? goal.subjectCount : 0,
    restWeekdays: safeRestWeekdaysOn(goal.restSchedule, tomorrow),
  };
}

export function validateGoalEditDraft(type: GoalDocument['type'], draft: GoalEditDraft, now: number) {
  return {
    targetHours: validateTargetHours(draft.targetHoursText),
    examDate: validateExamDate(draft.examDate, now),
    minDailyMinutes: validateDailyMinutes(draft.minDailyMinutes, '1日の最低勉強時間'),
    goalDailyMinutes: validateDailyMinutes(draft.goalDailyMinutes, '1日の努力目標勉強時間'),
    dailyOrder: validateGoalNotLessThanMin(draft.minDailyMinutes, draft.goalDailyMinutes),
    targetDeviation: type === 'exam' ? validateDeviation(draft.targetDeviationText, '目標偏差値') : null,
    currentDeviation: type === 'exam' ? validateDeviation(draft.currentDeviationText, '現在の偏差値') : null,
    subjectCount: type === 'exam' && !isValidSubjectCount(draft.subjectCount) ? '受験科目数は1〜8科目で選択してください' : null,
    restWeekdays: isValidWeekdays(draft.restWeekdays) ? null : '休みの曜日が不正です',
  };
}

/**
 * Construct an explicit allowlist patch; no spreading goal documents or caller input into writes.
 * currentRestSchedule は編集を開いた時点の目標の restSchedule(未設定なら undefined)。
 * 明日からの休みの曜日が変わったときだけ、末尾に追記(または同日中の再変更なら置き換え)した
 * restSchedule を patch に含める(requirements 11「9-3 の詳しい仕様」・9-3c のルールと一致)。
 * 追記の結果が上限(REST_SCHEDULE_MAX_ENTRIES)を超える場合は保存しない(分かるエラー)。
 * currentRestSchedule が不正な値(9-3e の申し送り)で、かつ曜日を変えた場合も保存できない
 * (分かるエラー)。曜日を変えていなければ(開いたときの値=休みなしのまま)、不正でも保存できる
 */
export function buildGoalEditPatch(
  type: GoalDocument['type'], draft: GoalEditDraft, now: number, currentRestSchedule?: RestSchedule,
): GoalEditPatch {
  const errors = validateGoalEditDraft(type, draft, now);
  const error = Object.values(errors).find((value) => value !== null);
  if (error) throw new RangeError(error);
  const patch: GoalEditPatch = {
    targetHours: Number(draft.targetHoursText), examDate: draft.examDate,
    minDailyMinutes: draft.minDailyMinutes, goalDailyMinutes: draft.goalDailyMinutes,
  };
  if (type === 'exam') {
    patch.targetDeviation = Number(draft.targetDeviationText);
    patch.currentDeviation = Number(draft.currentDeviationText);
    patch.subjectCount = draft.subjectCount;
  }
  const today = toJstDateKey(now);
  const tomorrow = addDays(today, 1);
  const restScheduleInvalid = currentRestSchedule !== undefined && !isValidRestSchedule(currentRestSchedule);
  const openedRestWeekdays = safeRestWeekdaysOn(currentRestSchedule, tomorrow);
  if (JSON.stringify(openedRestWeekdays) !== JSON.stringify(draft.restWeekdays)) {
    if (restScheduleInvalid) {
      throw new RangeError('休みの曜日の設定を保存できませんでした。時間をおいて再度お試しください');
    }
    const after = appendRestScheduleChange(currentRestSchedule, today, draft.restWeekdays);
    if (after.length > REST_SCHEDULE_MAX_ENTRIES) {
      throw new RangeError('休みの曜日の変更回数が上限に達しました');
    }
    patch.restSchedule = after;
  }
  return patch;
}

export type GoalEditDeps = {
  update: (uid: string, goalId: string, patch: GoalEditPatch) => Promise<void>;
};

export async function saveGoalEdit(deps: GoalEditDeps, params: {
  uid: string; goalId: string; type: GoalDocument['type']; draft: GoalEditDraft; now: number;
  currentRestSchedule?: RestSchedule;
}): Promise<GoalEditPatch> {
  if (!params.uid || !params.goalId) throw new Error('有効な目標がありません');
  const patch = buildGoalEditPatch(params.type, params.draft, params.now, params.currentRestSchedule);
  // A single document update is atomic, and never creates/replaces a goal or touches history.
  await deps.update(params.uid, params.goalId, patch);
  return patch;
}
