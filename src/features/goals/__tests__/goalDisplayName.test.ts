import { OTHER_CERTIFICATION_ID } from '../../onboarding/types';
import { resolveGoalDisplayName } from '../goalDisplayName';

/**
 * ホーム上部「○○まであと○日」(requirements 4-6、2026-12-15 ユーザー決定)の「○○」の解決(8-14)。
 */
describe('resolveGoalDisplayName', () => {
  it('受験ルートは大学名を出さず「exam」として返す', () => {
    expect(resolveGoalDisplayName({ type: 'exam', university: '合格大学' })).toEqual({ type: 'exam' });
  });

  it('一覧の資格は資格名を返す', () => {
    expect(resolveGoalDisplayName({
      type: 'cert', certId: 'real-estate-transaction-specialist', certOtherName: '',
    })).toEqual({ type: 'cert', name: '宅地建物取引士' });
  });

  it('「その他」は入力した資格名を返す', () => {
    expect(resolveGoalDisplayName({
      type: 'cert', certId: OTHER_CERTIFICATION_ID, certOtherName: '独自の資格',
    })).toEqual({ type: 'cert', name: '独自の資格' });
  });

  it('「その他」で資格名が空文字なら null', () => {
    expect(resolveGoalDisplayName({
      type: 'cert', certId: OTHER_CERTIFICATION_ID, certOtherName: '',
    })).toBeNull();
  });

  it('一覧にない資格IDなら null', () => {
    expect(resolveGoalDisplayName({
      type: 'cert', certId: 'not-a-real-cert-id', certOtherName: '',
    })).toBeNull();
  });

  it.each([
    undefined,
    {},
    { type: 'unsupported' },
    { type: 'cert', certId: 1, certOtherName: '' },
    { type: 'cert', certId: 'it-passport', certOtherName: null },
  ])('形が不正な場合は null: %j', (data) => {
    expect(resolveGoalDisplayName(data as Record<string, unknown> | undefined)).toBeNull();
  });
});
