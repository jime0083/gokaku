import { INITIAL_ONBOARDING_DRAFT, OTHER_CERTIFICATION_ID, type OnboardingDraft } from '../types';
import {
  hasUserEditedTargetHours,
  resolveAutoFillClearPatch,
  resolveAutoFillPatch,
  resolveAutoFillPatchForUpdate,
} from '../targetHoursAutoFill';

const draft = (overrides: Partial<OnboardingDraft> = {}): OnboardingDraft => ({
  ...INITIAL_ONBOARDING_DRAFT,
  ...overrides,
});

describe('hasUserEditedTargetHours', () => {
  it('未入力は書き換えていない', () => {
    expect(hasUserEditedTargetHours(draft())).toBe(false);
  });

  it('自動で入れた値と一致する場合は書き換えていない', () => {
    expect(
      hasUserEditedTargetHours(draft({ targetHoursText: '1800', autoFilledTargetHoursText: '1800' })),
    ).toBe(false);
  });

  it('自動で入れた値と異なる場合は書き換えている', () => {
    expect(
      hasUserEditedTargetHours(draft({ targetHoursText: '1234', autoFilledTargetHoursText: '1800' })),
    ).toBe(true);
  });

  it('自動入力の記録がない(旧形式の保存データ)場合、何か入力されていれば書き換えとみなす', () => {
    expect(
      hasUserEditedTargetHours(draft({ targetHoursText: '100', autoFilledTargetHoursText: null })),
    ).toBe(true);
  });

  it('自動で入れた値を空にした場合は書き換えている(P-192)', () => {
    expect(
      hasUserEditedTargetHours(draft({ targetHoursText: '', autoFilledTargetHoursText: '1800' })),
    ).toBe(true);
  });

  it('初めから空欄(資格の「その他」など、自動入力の記録がない)場合は書き換えていない', () => {
    expect(
      hasUserEditedTargetHours(draft({ targetHoursText: '', autoFilledTargetHoursText: null })),
    ).toBe(false);
  });
});

describe('resolveAutoFillPatch', () => {
  it('未入力の場合、概算の上限を自動で入れる', () => {
    expect(resolveAutoFillPatch(draft(), 1800)).toEqual({
      targetHoursText: '1800',
      autoFilledTargetHoursText: '1800',
    });
  });

  it('前回自動で入れた値のまま(書き換えていない)場合、新しい上限に置き換える', () => {
    expect(
      resolveAutoFillPatch(draft({ targetHoursText: '1800', autoFilledTargetHoursText: '1800' }), 4050),
    ).toEqual({ targetHoursText: '4050', autoFilledTargetHoursText: '4050' });
  });

  it('ユーザーが自分で書き換えていた場合は null(更新しない)', () => {
    expect(
      resolveAutoFillPatch(draft({ targetHoursText: '1234', autoFilledTargetHoursText: '1800' }), 4050),
    ).toBeNull();
  });

  it('自動で入れた値を空にしていた場合は null(空欄のまま。P-192)', () => {
    expect(
      resolveAutoFillPatch(draft({ targetHoursText: '', autoFilledTargetHoursText: '1800' }), 4050),
    ).toBeNull();
  });

  it('すでに同じ値が入っている場合は null(更新不要)', () => {
    expect(
      resolveAutoFillPatch(draft({ targetHoursText: '1800', autoFilledTargetHoursText: '1800' }), 1800),
    ).toBeNull();
  });

  it('20,000時間を超える上限は20,000に切り詰める', () => {
    expect(resolveAutoFillPatch(draft(), 25_000)).toEqual({
      targetHoursText: '20000',
      autoFilledTargetHoursText: '20000',
    });
  });
});

describe('resolveAutoFillClearPatch', () => {
  it('自動で入れた値のまま(書き換えていない)場合、空欄に戻す', () => {
    expect(
      resolveAutoFillClearPatch(draft({ targetHoursText: '100', autoFilledTargetHoursText: '100' })),
    ).toEqual({ targetHoursText: '', autoFilledTargetHoursText: null });
  });

  it('ユーザーが自分で書き換えていた場合は null(残す)', () => {
    expect(
      resolveAutoFillClearPatch(draft({ targetHoursText: '1234', autoFilledTargetHoursText: '100' })),
    ).toBeNull();
  });

  it('自動で入れた値を空にしていた場合は null(空欄のまま。P-192)', () => {
    expect(
      resolveAutoFillClearPatch(draft({ targetHoursText: '', autoFilledTargetHoursText: '100' })),
    ).toBeNull();
  });

  it('すでに空欄の場合は null(更新不要)', () => {
    expect(resolveAutoFillClearPatch(draft())).toBeNull();
  });
});

/**
 * resolveAutoFillPatchForUpdate: OnboardingDraftContext.updateDraft の中で、決め手を含む patch を
 * 検知して目標勉強時間の自動入れ直しをまとめて判定する(problem P-195。3-E2E-4c)
 */
describe('resolveAutoFillPatchForUpdate', () => {
  it('受験: 決め手(偏差値・科目数)を含まない patch には何もしない', () => {
    const prev = draft({
      type: 'exam',
      targetDeviationText: '60.0',
      currentDeviationText: '50.0',
      subjectCount: 3,
      targetHoursText: '1800',
      autoFilledTargetHoursText: '1800',
    });
    expect(resolveAutoFillPatchForUpdate(prev, { targetHoursText: '999' })).toBeNull();
    expect(resolveAutoFillPatchForUpdate(prev, { examDate: '2099-01-01' })).toBeNull();
  });

  it('受験: 偏差値が決め手として valid になった瞬間に新しい上限を入れる', () => {
    const prev = draft({
      type: 'exam',
      targetDeviationText: '60.0',
      currentDeviationText: '',
      subjectCount: 3,
    });
    expect(resolveAutoFillPatchForUpdate(prev, { currentDeviationText: '50.0' })).toEqual({
      targetHoursText: '1800',
      autoFilledTargetHoursText: '1800',
    });
  });

  it('受験: 入力途中(範囲外・未入力)で例外が起きても null(入力中にエラーにしない)', () => {
    const prev = draft({ type: 'exam', targetDeviationText: '', currentDeviationText: '', subjectCount: 3 });
    expect(resolveAutoFillPatchForUpdate(prev, { targetDeviationText: '6' })).toBeNull();
  });

  it('受験: 科目数の変更が決め手として新しい上限に置き換える(書き換えていない場合)', () => {
    const prev = draft({
      type: 'exam',
      targetDeviationText: '60.0',
      currentDeviationText: '50.0',
      subjectCount: 3,
      targetHoursText: '1800',
      autoFilledTargetHoursText: '1800',
    });
    expect(resolveAutoFillPatchForUpdate(prev, { subjectCount: 4 })).toEqual({
      targetHoursText: '2400',
      autoFilledTargetHoursText: '2400',
    });
  });

  it('受験: 書き換えていた場合は決め手が変わっても null(残す)', () => {
    const prev = draft({
      type: 'exam',
      targetDeviationText: '60.0',
      currentDeviationText: '50.0',
      subjectCount: 3,
      targetHoursText: '1234',
      autoFilledTargetHoursText: '1800',
    });
    expect(resolveAutoFillPatchForUpdate(prev, { targetDeviationText: '70.0' })).toBeNull();
  });

  it('資格: certId を含まない patch には何もしない', () => {
    const prev = draft({ type: 'cert', certId: 'it-passport' });
    expect(resolveAutoFillPatchForUpdate(prev, { certOtherName: 'x' })).toBeNull();
  });

  it('資格: 資格を選び直した瞬間に新しい上限を入れる', () => {
    const prev = draft({
      type: 'cert',
      certId: 'it-passport',
      targetHoursText: '100',
      autoFilledTargetHoursText: '100',
    });
    expect(resolveAutoFillPatchForUpdate(prev, { certId: 'bookkeeping-2' })).toEqual({
      targetHoursText: '500',
      autoFilledTargetHoursText: '500',
    });
  });

  it('資格: 「その他」に変えた瞬間に空欄へ戻す(書き換えていない場合)', () => {
    const prev = draft({
      type: 'cert',
      certId: 'it-passport',
      targetHoursText: '100',
      autoFilledTargetHoursText: '100',
    });
    expect(resolveAutoFillPatchForUpdate(prev, { certId: OTHER_CERTIFICATION_ID })).toEqual({
      targetHoursText: '',
      autoFilledTargetHoursText: null,
    });
  });
});
