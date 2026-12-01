import { calculateExamEstimatedHours, getCertificationEstimate, resolveInitialTargetHours } from '@shared/index';

import { OTHER_CERTIFICATION_ID, type OnboardingDraft } from './types';

/**
 * 目標勉強時間の自動入力(概算の上限)に関する判定(requirements 4-2 の 5, 2026-10-09 決定)。
 * 「ユーザーが自分で書き換えたか」は、現在の値が「最後に自動で入れた値」(autoFilledTargetHoursText)と
 * 一致するかどうかで判定する(自動で入れた後に何も変えていなければ一致したまま)。
 * 概算の決め手(受験: 偏差値・科目数、資格: 選んだ資格)を戻って変えた場合、この判定を使って
 * 「ユーザーが書き換えていない」ときだけ新しい上限に置き換える
 * (resolveAutoFillPatchForUpdate が OnboardingDraftContext の更新の1か所で使う。problem P-195)
 */

/**
 * 現在の目標勉強時間が、ユーザー自身の書き換えによるものか(自動で入れた値と異なるか)。
 * 自動で入れた値を空にした場合も書き換えとみなす(problem P-192)。
 * 自動入力の記録がない(資格の「その他」で初めから空欄、または旧形式の保存データ)場合は、
 * 何か入力されているときだけ書き換えとみなす
 */
export function hasUserEditedTargetHours(draft: OnboardingDraft): boolean {
  if (draft.autoFilledTargetHoursText === null) {
    return draft.targetHoursText.length > 0;
  }
  return draft.targetHoursText !== draft.autoFilledTargetHoursText;
}

/**
 * 概算の上限(upperHours)から、目標勉強時間を自動で入れ(直す)ための更新内容を返す。
 * ユーザーが自分で書き換えていた場合、または既に同じ値が入っている場合は null(更新不要)
 */
export function resolveAutoFillPatch(
  draft: OnboardingDraft,
  upperHours: number,
): Pick<OnboardingDraft, 'targetHoursText' | 'autoFilledTargetHoursText'> | null {
  if (hasUserEditedTargetHours(draft)) {
    return null;
  }
  const next = String(resolveInitialTargetHours(upperHours));
  if (draft.targetHoursText === next && draft.autoFilledTargetHoursText === next) {
    return null;
  }
  return { targetHoursText: next, autoFilledTargetHoursText: next };
}

/**
 * 概算がない場合(資格ルートの「その他」)に、自動で入れていた値なら空欄に戻すための更新内容を返す。
 * ユーザーが自分で書き換えていた場合、または既に空欄の場合は null(更新不要)
 */
export function resolveAutoFillClearPatch(
  draft: OnboardingDraft,
): Pick<OnboardingDraft, 'targetHoursText' | 'autoFilledTargetHoursText'> | null {
  if (hasUserEditedTargetHours(draft)) {
    return null;
  }
  if (draft.targetHoursText.length === 0 && draft.autoFilledTargetHoursText === null) {
    return null;
  }
  return { targetHoursText: '', autoFilledTargetHoursText: null };
}

/**
 * 概算の決め手(受験: targetDeviationText・currentDeviationText・subjectCount、資格: certId)が
 * patch に含まれているときだけ、同じ更新の中で目標勉強時間の自動入れ直しを判定する
 * (OnboardingDraftContext の updateDraft から呼ぶ、1か所にまとめた判定。problem P-195)。
 *
 * 決め手を含まない patch(目標勉強時間そのものの入力・試験日・1日の時間など)には何もしない(null)。
 * これにより、概算の画面(estimate.tsx・cert-estimate.tsx)を一度も開かず・フォーカスしなくても、
 * 決め手が変わった瞬間に判定・端末保存される。偏差値・科目数の入力途中(範囲外・0.1刻みでない等で
 * 概算が計算できない状態)は例外を握りつぶして null を返す(入力中にエラーにしない)
 */
export function resolveAutoFillPatchForUpdate(
  prev: OnboardingDraft,
  patch: Partial<OnboardingDraft>,
): Pick<OnboardingDraft, 'targetHoursText' | 'autoFilledTargetHoursText'> | null {
  const next: OnboardingDraft = { ...prev, ...patch };

  if (next.type === 'exam') {
    const decisionFactorChanged =
      'targetDeviationText' in patch || 'currentDeviationText' in patch || 'subjectCount' in patch;
    if (!decisionFactorChanged) {
      return null;
    }
    let upperHours: number;
    try {
      const result = calculateExamEstimatedHours({
        currentDeviation: Number(next.currentDeviationText),
        targetDeviation: Number(next.targetDeviationText),
        subjectCount: next.subjectCount,
      });
      if (result.status !== 'ok') {
        return null;
      }
      upperHours = result.upperHours;
    } catch {
      return null;
    }
    return resolveAutoFillPatch(next, upperHours);
  }

  if (next.type === 'cert') {
    if (!('certId' in patch) || next.certId === null) {
      return null;
    }
    if (next.certId === OTHER_CERTIFICATION_ID) {
      return resolveAutoFillClearPatch(next);
    }
    let upperHours: number;
    try {
      upperHours = getCertificationEstimate(next.certId).upperHours;
    } catch {
      return null;
    }
    return resolveAutoFillPatch(next, upperHours);
  }

  return null;
}
