import AsyncStorage from '@react-native-async-storage/async-storage';
import { cleanup, fireEvent, screen, waitFor } from 'expo-router/testing-library';

import { renderApp } from '@/test-utils/renderApp';

/**
 * problem P-195 の回帰テスト: 戻って概算の決め手(受験: 偏差値・科目数、資格: 選んだ資格)を変え、
 * 概算の画面(estimate.tsx・cert-estimate.tsx)を一度も表示せずにアプリを終了して再開しても、
 * requirements 4-2 の 5 のとおり「書き換えていなければ新しい上限に置き換える」ことを確かめる。
 *
 * 3-E2E-4c の修正: 目標勉強時間の自動入れ直しを、概算の画面の表示(useFocusEffect)ではなく、
 * 決め手を更新する瞬間(OnboardingDraftContext.updateDraft の中の resolveAutoFillPatchForUpdate)
 * で行うようにしたため、概算の画面を一度も開かなくても決め手が変わった時点で判定・端末保存される。
 *
 * 「アプリの終了・再開」は、src/test-utils/renderApp.ts の renderApp を使って本物の RootLayout を
 * 一度 cleanup() で完全にアンマウントし、もう一度 renderApp('/') で描画し直す(AsyncStorage は
 * クリアしない)ことで再現する。初回起動画面の「はじめる」(index.tsx の handleStart)は、端末の
 * 一時保存から resolveOnboardingResumeRoute で再開先を決めるため、本物の再開の仕組みをそのまま使う
 */
jest.mock('@/features/billing/subscriptionRepository', () => ({
  loadSubscriptionSession: jest.fn(async (uid: string) => ({
    uid, registered: true, xLinked: true, access: 'allowed' as const,
  })),
  subscribeSubscriptionAuth: jest.fn(() => jest.fn()),
}));

jest.mock('@/features/account/accountActionService', () => ({
  accountActionService: {
    inspectPending: jest.fn(async () => ({
      checkpoint: null, nativeBlock: null, retryOnly: false,
    })),
    perform: jest.fn(),
    resume: jest.fn(),
  },
}), { virtual: true });

/** 初回起動画面から「はじめる」を押し、続きの画面(初回は受験/資格の選択画面)へ進む */
async function pressStart(): Promise<void> {
  await waitFor(() => screen.getByTestId('onboarding-start-button'));
  await fireEvent.press(screen.getByTestId('onboarding-start-button'));
}

/** アプリの終了・再開を模す(本物の RootLayout を一度アンマウントし、もう一度描画し直す) */
async function restartApp(): Promise<void> {
  await cleanup();
  await renderApp('/');
}

/** 受験ルート: 大学入力まで進め、偏差値 60.0/50.0・科目数3(初期値)で初めて概算の上限(1800)を見る */
async function startExamAndReachTargetHours(): Promise<void> {
  await renderApp('/');
  await pressStart();

  await waitFor(() => screen.getByTestId('route-select-exam-button'));
  await fireEvent.press(screen.getByTestId('route-select-exam-button'));

  await waitFor(() => screen.getByTestId('university-input'));
  await fireEvent.changeText(screen.getByTestId('university-input'), '合格大学');
  await fireEvent.press(screen.getByTestId('university-next-button'));

  await waitFor(() => screen.getByTestId('target-deviation-input'));
  await fireEvent.changeText(screen.getByTestId('target-deviation-input'), '60.0');
  await fireEvent.changeText(screen.getByTestId('current-deviation-input'), '50.0');
  await fireEvent.press(screen.getByTestId('deviation-next-button'));

  await waitFor(() => screen.getByTestId('estimate-range-text'));
  await fireEvent.press(screen.getByTestId('estimate-next-button'));

  await waitFor(() => screen.getByTestId('target-hours-input'));
  expect(screen.getByTestId('target-hours-input').props.value).toBe('1800');
}

/** 目標時間の画面から、概算の画面を2回「戻る」で経由して偏差値画面まで戻る */
async function backToDeviationFromTargetHours(): Promise<void> {
  await fireEvent.press(screen.getByTestId('target-back-button'));
  await waitFor(() => screen.getByTestId('estimate-range-text'));
  await fireEvent.press(screen.getByTestId('estimate-back-button'));
  await waitFor(() => screen.getByTestId('target-deviation-input'));
}

describe('決め手を変えて概算の画面を通らずに終了・再開(受験ルート。problem P-195)', () => {
  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
  });

  it('偏差値を変えて終了・再開しても、書き換えていなければ新しい概算の上限になる', async () => {
    await startExamAndReachTargetHours();
    await backToDeviationFromTargetHours();

    // 偏差値を変える(60.0 → 70.0)。概算の画面には一度も進まずアプリを終了する
    await fireEvent.changeText(screen.getByTestId('target-deviation-input'), '70.0');

    await restartApp();
    await pressStart();

    await waitFor(() => screen.getByTestId('target-hours-input'));
    // 4科目ではなく3科目のまま、50.0→70.0: 上限 Σ(幅×50×3×係数) = 10×50×3×1.2 + 10×50×3×1.5 = 1,800+2,250 = 4,050
    expect(screen.getByTestId('target-hours-input').props.value).toBe('4050');
  });

  it('科目数を変えて終了・再開しても、書き換えていなければ新しい概算の上限になる', async () => {
    await startExamAndReachTargetHours();
    await backToDeviationFromTargetHours();

    // 科目数を増やす(3→4)。概算の画面には一度も進まずアプリを終了する
    await fireEvent.press(screen.getByTestId('subject-count-increment-button'));

    await restartApp();
    await pressStart();

    await waitFor(() => screen.getByTestId('target-hours-input'));
    // 4科目、50.0→60.0: 上限 10×50×4×1.2 = 2,400(mokuhyo.txt 2)
    expect(screen.getByTestId('target-hours-input').props.value).toBe('2400');
  });

  it('自分で書き換えてから偏差値を変えて終了・再開しても、書き換えた値が残る', async () => {
    await startExamAndReachTargetHours();

    await fireEvent.changeText(screen.getByTestId('target-hours-input'), '1234');
    await waitFor(() => expect(screen.getByTestId('target-hours-input').props.value).toBe('1234'));

    await backToDeviationFromTargetHours();
    await fireEvent.changeText(screen.getByTestId('target-deviation-input'), '70.0');

    await restartApp();
    await pressStart();

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('1234');
  });

  it('欄を空にしてから偏差値を変えて終了・再開しても、空欄のまま(概算の画面を見ても書き換わらない)', async () => {
    await startExamAndReachTargetHours();

    await fireEvent.changeText(screen.getByTestId('target-hours-input'), '');
    await waitFor(() => expect(screen.getByTestId('target-hours-input').props.value).toBe(''));

    await backToDeviationFromTargetHours();
    await fireEvent.changeText(screen.getByTestId('target-deviation-input'), '70.0');

    await restartApp();
    await pressStart();

    // 目標勉強時間が空欄のため、再開先は概算の画面(resolveOnboardingResumeRoute)。
    // 新しい偏差値(70.0)の概算が表示されるが、目標勉強時間への書き込みは起きない
    await waitFor(() => screen.getByTestId('estimate-range-text'));
    expect(screen.getByTestId('estimate-range-text').props.children.join('')).toBe('約2,430〜4,050時間');
    await fireEvent.press(screen.getByTestId('estimate-next-button'));

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('');
  });
});

describe('決め手を変えて概算の画面を通らずに終了・再開(資格ルート。problem P-195)', () => {
  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
  });

  it('資格を選び直した直後(概算の画面を待たずに)終了・再開しても、新しい概算の上限になる', async () => {
    await renderApp('/');
    await pressStart();

    await waitFor(() => screen.getByTestId('route-select-cert-button'));
    await fireEvent.press(screen.getByTestId('route-select-cert-button'));

    await waitFor(() => screen.getByTestId('cert-search-input'));
    await fireEvent.press(screen.getByTestId('cert-row-it-passport'));

    await waitFor(() => screen.getByTestId('cert-estimate-amount-text'));
    await fireEvent.press(screen.getByTestId('cert-estimate-next-button'));

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('100');

    // 戻って別の資格を選び直す
    await fireEvent.press(screen.getByTestId('target-back-button'));
    await waitFor(() => screen.getByTestId('cert-estimate-amount-text'));
    await fireEvent.press(screen.getByTestId('cert-estimate-back-button'));

    await waitFor(() => screen.getByTestId('cert-search-input'));
    // 資格を選ぶとすぐに概算の画面へ push されるが、その概算の画面を待たずにアプリを終了する
    await fireEvent.press(screen.getByTestId('cert-row-bookkeeping-2'));

    await restartApp();
    await pressStart();

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('500');
  });

  it('資格から「その他」に変えて(概算の画面がそもそもない)終了・再開しても、空欄のまま', async () => {
    await renderApp('/');
    await pressStart();

    await waitFor(() => screen.getByTestId('route-select-cert-button'));
    await fireEvent.press(screen.getByTestId('route-select-cert-button'));

    await waitFor(() => screen.getByTestId('cert-search-input'));
    await fireEvent.press(screen.getByTestId('cert-row-it-passport'));

    await waitFor(() => screen.getByTestId('cert-estimate-amount-text'));
    await fireEvent.press(screen.getByTestId('cert-estimate-next-button'));

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('100');

    await fireEvent.press(screen.getByTestId('target-back-button'));
    await waitFor(() => screen.getByTestId('cert-estimate-amount-text'));
    await fireEvent.press(screen.getByTestId('cert-estimate-back-button'));

    await waitFor(() => screen.getByTestId('cert-search-input'));
    await fireEvent.press(screen.getByTestId('cert-row-other'));

    await waitFor(() => screen.getByTestId('cert-other-name-input'));
    await fireEvent.changeText(screen.getByTestId('cert-other-name-input'), '〇〇検定');
    // 「その他」には概算の画面そのものがない。資格名を入れただけでアプリを終了する(「次へ」は押さない)

    await restartApp();
    await pressStart();

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('');
  });
});
