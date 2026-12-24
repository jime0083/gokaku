import AsyncStorage from '@react-native-async-storage/async-storage';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';
import { useEffect, useRef } from 'react';

import { OnboardingDraftProvider, useOnboardingDraft } from '@/features/onboarding/OnboardingDraftContext';
import { OTHER_CERTIFICATION_ID } from '@/features/onboarding/types';
import type { OnboardingDraft } from '@/features/onboarding/types';
import DailyTimeScreen from '@/app/onboarding/daily-time';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn() }),
}));

async function renderScreen() {
  const result = await render(
    <OnboardingDraftProvider>
      <DailyTimeScreen />
    </OnboardingDraftProvider>,
  );
  await waitFor(() => screen.getByTestId('min-daily-time-row'));
  return result;
}

/** 概算の決め手(受験: 偏差値・科目数、資格: certId)を先に設定してから DailyTimeScreen を描画する
 * (9-0e: 削除した estimate.tsx・cert-estimate.tsx の表示をこの画面に移した分のテスト) */
function Setup({ patch }: { patch: Partial<OnboardingDraft> }) {
  const { updateDraft } = useOnboardingDraft();
  const appliedRef = useRef(false);
  useEffect(() => {
    if (!appliedRef.current) {
      appliedRef.current = true;
      updateDraft(patch);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <DailyTimeScreen />;
}

async function renderScreenWithPatch(patch: Partial<OnboardingDraft>) {
  const result = await render(
    <OnboardingDraftProvider>
      <Setup patch={patch} />
    </OnboardingDraftProvider>,
  );
  await waitFor(() => screen.getByTestId('min-daily-time-row'));
  return result;
}

describe('DailyTimeScreen(オンボーディング 6歩目。P-014 対応: タップで下からドラムロール)', () => {
  afterEach(async () => {
    await AsyncStorage.clear();
  });

  it('初期表示は「未設定」で、次へが押せず、エラー文言も出さない', async () => {
    await renderScreen();
    expect(screen.getByTestId('min-daily-time-value').props.children).toBe('未設定');
    expect(screen.getByTestId('goal-daily-time-value').props.children).toBe('未設定');
    expect(screen.getByTestId('daily-time-next-button')).toBeDisabled();
    expect(screen.queryByTestId('min-daily-minutes-error')).toBeNull();
    expect(screen.queryByTestId('goal-daily-minutes-error')).toBeNull();
    // ドラムロールは行をタップするまで表示されない
    expect(screen.queryByTestId('min-hour-picker')).toBeNull();
  });

  it('行をタップするとドラムロールと完了ボタンが表示される', async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId('min-daily-time-row'));
    expect(screen.getByTestId('min-hour-picker')).toBeOnTheScreen();
    expect(screen.getByTestId('min-minute-picker')).toBeOnTheScreen();
    expect(screen.getByTestId('daily-time-sheet-done-button')).toBeOnTheScreen();
  });

  it('値を動かさずに完了を押しても、表示されている値(0時間10分)で確定する', async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId('min-daily-time-row'));
    await fireEvent.press(screen.getByTestId('daily-time-sheet-done-button'));

    expect(screen.getByTestId('min-daily-time-value').props.children).toBe('0時間10分');
    // 完了後はドラムロールが閉じる
    expect(screen.queryByTestId('min-hour-picker')).toBeNull();
  });

  it('ドラムロールを操作してから完了を押すと、その値で確定する', async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId('goal-daily-time-row'));
    await fireEvent(screen.getByTestId('goal-hour-picker'), 'valueChange', 2);
    await fireEvent.press(screen.getByTestId('daily-time-sheet-done-button'));

    expect(screen.getByTestId('goal-daily-time-value').props.children).toBe('2時間10分');
  });

  it('努力目標 < 最低 の場合はエラーを表示し、次へが押せない(不正な入力)', async () => {
    await renderScreen();
    // 最低を 2時間10分 に確定
    await fireEvent.press(screen.getByTestId('min-daily-time-row'));
    await fireEvent(screen.getByTestId('min-hour-picker'), 'valueChange', 2);
    await fireEvent.press(screen.getByTestId('daily-time-sheet-done-button'));

    // 努力目標を 0時間10分(最低より少ない)のまま確定
    await fireEvent.press(screen.getByTestId('goal-daily-time-row'));
    await fireEvent.press(screen.getByTestId('daily-time-sheet-done-button'));

    expect(screen.getByTestId('goal-vs-min-error')).toBeOnTheScreen();
    expect(screen.getByTestId('daily-time-next-button')).toBeDisabled();
  });

  it('努力目標 ≥ 最低 なら次へが押せる', async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId('min-daily-time-row'));
    await fireEvent.press(screen.getByTestId('daily-time-sheet-done-button'));
    await fireEvent.press(screen.getByTestId('goal-daily-time-row'));
    await fireEvent(screen.getByTestId('goal-hour-picker'), 'valueChange', 1);
    await fireEvent.press(screen.getByTestId('daily-time-sheet-done-button'));

    expect(screen.queryByTestId('goal-vs-min-error')).toBeNull();
    expect(screen.getByTestId('daily-time-next-button')).not.toBeDisabled();
  });

  it('16時間に合わせると分の選択は0分のみに制限される(16時間10分以上を防ぐ)', async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId('min-daily-time-row'));
    await fireEvent(screen.getByTestId('min-hour-picker'), 'valueChange', 16);
    expect(screen.getByTestId('min-minute-picker').props.selectedValue).toBe(0);
  });

  it('0時間に戻すと、分の既定値(10分)に戻る(0時間0分を選べないようにする)', async () => {
    await renderScreen();
    await fireEvent.press(screen.getByTestId('min-daily-time-row'));
    await fireEvent(screen.getByTestId('min-hour-picker'), 'valueChange', 16);
    await fireEvent(screen.getByTestId('min-hour-picker'), 'valueChange', 0);
    expect(screen.getByTestId('min-minute-picker').props.selectedValue).toBe(10);
  });

  it('見出しが「1日の最低目標時間と努力目標時間を入力してください」で、work from home のアニメーションを表示する' +
    '(9-0e requirements 11「オンボーディングの修正」5)', async () => {
    await renderScreen();
    expect(screen.getByText('1日の最低目標時間と努力目標時間を入力してください')).toBeOnTheScreen();
    expect(screen.getByTestId('daily-time-work-from-home-animation')).toBeOnTheScreen();
  });

  it('「1回の計測は最長16時間で自動で止まります」を表示する(10-1f。requirements 12)', async () => {
    await renderScreen();
    expect(screen.getByTestId('daily-time-time-limit-notice')).toHaveTextContent(
      '1回の計測は最長16時間で自動で止まります',
    );
  });
});

describe('DailyTimeScreen の必要勉強時間の概算の要素(9-0e requirements 11「オンボーディングの修正」4。' +
  '削除した estimate.tsx・cert-estimate.tsx の表示をこの画面の入力欄の上に移した)', () => {
  afterEach(async () => {
    await AsyncStorage.clear();
  });

  it('資格(範囲あり・宅地建物取引士): 「約300〜400時間」と「あくまで目安です」を表示し、出典は出さない', async () => {
    await renderScreenWithPatch({ type: 'cert', certId: 'real-estate-transaction-specialist' });
    expect(screen.getByTestId('daily-time-estimate-range-text')).toHaveTextContent('約300〜400時間');
    expect(screen.getByTestId('daily-time-estimate-disclaimer-text')).toHaveTextContent('あくまで目安です');
    expect(screen.queryByText(/出典/)).toBeNull();
  });

  it('資格(1つの値・司法書士): 「約3,000時間」を表示する(3桁区切り)', async () => {
    await renderScreenWithPatch({ type: 'cert', certId: 'judicial-scrivener' });
    expect(screen.getByTestId('daily-time-estimate-range-text')).toHaveTextContent('約3,000時間');
  });

  it('資格「その他」の場合は要素を出さない', async () => {
    await renderScreenWithPatch({ type: 'cert', certId: OTHER_CERTIFICATION_ID });
    expect(screen.queryByTestId('daily-time-estimate-range-text')).toBeNull();
    expect(screen.queryByTestId('daily-time-estimate-not-needed-text')).toBeNull();
    expect(screen.queryByTestId('daily-time-estimate-disclaimer-text')).toBeNull();
  });

  it('受験(目標 > 現在。3科目 50.0→60.0): 「約1,080〜1,800時間」を表示する', async () => {
    await renderScreenWithPatch({
      type: 'exam',
      targetDeviationText: '60.0',
      currentDeviationText: '50.0',
      subjectCount: 3,
    });
    expect(screen.getByTestId('daily-time-estimate-range-text')).toHaveTextContent('約1,080〜1,800時間');
    expect(screen.getByTestId('daily-time-estimate-disclaimer-text')).toHaveTextContent('あくまで目安です');
  });

  it('受験(目標 ≤ 現在): 「現在の偏差値で目標に届いています」を表示し、概算は出さない', async () => {
    await renderScreenWithPatch({
      type: 'exam',
      targetDeviationText: '50.0',
      currentDeviationText: '60.0',
      subjectCount: 3,
    });
    expect(screen.getByTestId('daily-time-estimate-not-needed-text')).toHaveTextContent(
      '現在の偏差値で目標に届いています',
    );
    expect(screen.queryByTestId('daily-time-estimate-range-text')).toBeNull();
  });
});
