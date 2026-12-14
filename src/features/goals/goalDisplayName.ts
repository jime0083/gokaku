import { getCertificationEstimate } from '@shared/index';

import { OTHER_CERTIFICATION_ID } from '../onboarding/types';

/**
 * ホーム上部「○○まであと○日」(requirements 4-6、2026-12-15 ユーザー決定)の「○○」。
 * 資格ルートは資格名(「その他」で入力した名前を含む)、受験ルートは「受験」(大学名は出さない)。
 */
export type GoalDisplayName =
  | { type: 'exam' }
  | { type: 'cert'; name: string };

/**
 * goals/{goalId} の生データ(type・certId・certOtherName)から表示名を求める。
 * 形が不正・一覧にない資格ID・空の「その他」資格名の場合は null
 * (呼び出し側は通信エラー(requirements 4-8)と同じ扱いにする)。
 */
export function resolveGoalDisplayName(data: Record<string, unknown> | undefined): GoalDisplayName | null {
  if (!data) {
    return null;
  }
  if (data.type === 'exam') {
    return { type: 'exam' };
  }
  if (data.type !== 'cert') {
    return null;
  }
  const certId = data.certId;
  const certOtherName = data.certOtherName;
  if (typeof certId !== 'string' || typeof certOtherName !== 'string') {
    return null;
  }
  if (certId === OTHER_CERTIFICATION_ID) {
    return certOtherName.length > 0 ? { type: 'cert', name: certOtherName } : null;
  }
  try {
    return { type: 'cert', name: getCertificationEstimate(certId).name };
  } catch {
    return null;
  }
}
