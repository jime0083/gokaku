import {
  validateCertOtherName,
  validateDailyMinutes,
  validateDeviation,
  validateExamDate,
  validateGoalNotLessThanMin,
  validateTargetHours,
  validateUniversity,
} from './validation';
import { OTHER_CERTIFICATION_ID, type OnboardingDraft } from './types';

/** オンボーディング(受験ルート・資格ルート)の画面パス */
export type OnboardingRoute =
  | '/onboarding'
  | '/onboarding/university'
  | '/onboarding/deviation'
  | '/onboarding/cert-select'
  | '/onboarding/target'
  | '/onboarding/daily-time'
  | '/onboarding/rest-days'
  | '/onboarding/pace';

/**
 * 受験ルートの画面の並び順(「戻る」の行き先をここから決める。requirements 4-1, problem P-015)。
 * アプリ再起動後に途中の画面から再開した場合、入れ子の Stack にはその画面しか履歴がなく、
 * ナビゲーション側の「戻る」(router.back())だけでは正しい前の画面に戻れない。
 * そのため各画面の「戻る」は、実際の遷移履歴ではなくこの並び順から行き先を決める。
 * 9-0e: 必要勉強時間の概算のページ(estimate)を削除したため、deviation の次は target。
 * 9-3f: 休みの曜日を選ぶ画面(rest-days)を daily-time と pace の間に足した
 */
const EXAM_ROUTE_ORDER: readonly OnboardingRoute[] = [
  '/onboarding',
  '/onboarding/university',
  '/onboarding/deviation',
  '/onboarding/target',
  '/onboarding/daily-time',
  '/onboarding/rest-days',
  '/onboarding/pace',
];

/**
 * 資格ルートの画面の並び順(requirements 4-3)。9-0e: 必要勉強時間の概算のページ(cert-estimate)を
 * 削除したため、cert-select の次は target(一覧から選んだ場合・「その他」の場合のどちらも同じ順になり、
 * 以前あった CERT_OTHER_ROUTE_ORDER との差はなくなった)。9-3f: rest-days を daily-time と pace の間に足した
 */
const CERT_ROUTE_ORDER: readonly OnboardingRoute[] = [
  '/onboarding',
  '/onboarding/cert-select',
  '/onboarding/target',
  '/onboarding/daily-time',
  '/onboarding/rest-days',
  '/onboarding/pace',
];

/**
 * 「戻る」の行き先の判定に使うステップ順の配列を、現在の画面と draft から選ぶ。
 * university・deviation は受験ルートにしかない画面、cert-select は資格ルートにしかない画面のため、
 * 画面自体から一意に決まる。target・daily-time(と最初のステップの /onboarding)は両ルート共通の画面のため、
 * draft.type で決める
 */
function resolveRouteOrder(
  current: OnboardingRoute,
  draft: OnboardingDraft,
): readonly OnboardingRoute[] {
  if (current === '/onboarding/university' || current === '/onboarding/deviation') {
    return EXAM_ROUTE_ORDER;
  }
  if (current === '/onboarding/cert-select') {
    return CERT_ROUTE_ORDER;
  }
  if (draft.type === 'cert') {
    return CERT_ROUTE_ORDER;
  }
  return EXAM_ROUTE_ORDER;
}

/**
 * 「戻る」の行き先を、現在の画面のステップの並び順から決める(requirements 4-1, problem P-015)。
 * 最初のステップ(/onboarding。受験/資格の選択)には「戻る」がなく(9-0c)、この関数は呼ばれない
 * ため、current が最初のステップになることはない(呼び出し側は必ず1つ目より後のステップを渡す)
 */
export function resolveOnboardingBackRoute(
  current: OnboardingRoute,
  draft: OnboardingDraft,
): OnboardingRoute {
  const order = resolveRouteOrder(current, draft);
  const index = order.indexOf(current);
  return order[index > 0 ? index - 1 : 0];
}

/** 1日の最低・努力目標勉強時間が両方確定し、入力チェックを通っているか(ペース確認画面へ進めるか) */
function isDailyTimeComplete(draft: OnboardingDraft): boolean {
  return (
    validateDailyMinutes(draft.minDailyMinutes, '1日の最低勉強時間') === null &&
    validateDailyMinutes(draft.goalDailyMinutes, '1日の努力目標勉強時間') === null &&
    validateGoalNotLessThanMin(draft.minDailyMinutes, draft.goalDailyMinutes) === null
  );
}

/**
 * 資格ルートの再開先を判定する(resolveOnboardingResumeRoute の資格ルート部分。requirements 4-3)。
 * 9-0e: 概算のページを削除したため、資格を選んだ時点で目標勉強時間の自動入力が
 * OnboardingDraftContext.updateDraft の中で即座に反映される(targetHoursAutoFill.ts)。
 * そのため「概算画面へ」の分岐は無くなり、空欄のままなら次の判定(validateTargetHours)が
 * 目標入力画面への再開を担う
 */
function resolveCertResumeRoute(draft: OnboardingDraft, now: number): OnboardingRoute {
  if (draft.certId === null) {
    return '/onboarding/cert-select';
  }
  if (draft.certId === OTHER_CERTIFICATION_ID && validateCertOtherName(draft.certOtherName) !== null) {
    return '/onboarding/cert-select';
  }
  if (validateTargetHours(draft.targetHoursText) !== null || validateExamDate(draft.examDate, now) !== null) {
    return '/onboarding/target';
  }
  if (!isDailyTimeComplete(draft)) {
    return '/onboarding/daily-time';
  }
  return '/onboarding/pace';
}

/**
 * 端末に一時保存された入力から、再開すべき画面を決める(requirements 4-1: 「次に開いたときに同じ画面から続けられる」)。
 * 現在位置そのものは保存しないため、各画面の入力チェック(validation.ts)を使って
 * 「まだ入力が必要な、最初の画面」を順に判定する。now は「今日」の判定に使う(日本時間。requirements 3-1)。
 * 9-0e: 概算のページを削除したため、偏差値が確定した時点で目標勉強時間の自動入力が即座に反映される
 * (targetHoursAutoFill.ts)。そのため「概算画面へ」の分岐は無くなり、空欄のままなら次の判定
 * (validateTargetHours)が目標入力画面への再開を担う
 */
export function resolveOnboardingResumeRoute(draft: OnboardingDraft, now: number): OnboardingRoute {
  if (draft.type === 'cert') {
    return resolveCertResumeRoute(draft, now);
  }
  if (draft.type !== 'exam') {
    return '/onboarding';
  }
  if (validateUniversity(draft.university) !== null) {
    return '/onboarding/university';
  }
  const deviationsOk =
    validateDeviation(draft.targetDeviationText, '目標偏差値') === null &&
    validateDeviation(draft.currentDeviationText, '現在の偏差値') === null;
  if (!deviationsOk) {
    return '/onboarding/deviation';
  }
  if (validateTargetHours(draft.targetHoursText) !== null || validateExamDate(draft.examDate, now) !== null) {
    return '/onboarding/target';
  }
  if (!isDailyTimeComplete(draft)) {
    return '/onboarding/daily-time';
  }
  return '/onboarding/pace';
}
