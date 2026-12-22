import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, cleanup, fireEvent, screen, waitFor } from 'expo-router/testing-library';

import { renderApp } from '@/test-utils/renderApp';

/**
 * problem P-195 の回帰テスト: 戻って概算の決め手(受験: 偏差値・科目数、資格: 選んだ資格)を変え、
 * 目標入力画面(target)を一度も表示せずにアプリを終了して再開しても、
 * requirements 4-2 の 5 のとおり「書き換えていなければ新しい上限に置き換える」ことを確かめる。
 *
 * 3-E2E-4c の修正: 目標勉強時間の自動入れ直しを、概算の画面の表示(useFocusEffect)ではなく、
 * 決め手を更新する瞬間(OnboardingDraftContext.updateDraft の中の resolveAutoFillPatchForUpdate)
 * で行うようにしたため、概算の画面を一度も開かなくても決め手が変わった時点で判定・端末保存される。
 * 9-0e: 概算の専用ページ(estimate.tsx・cert-estimate.tsx)を削除し、1日の時間の画面の入力欄の
 * 上に表示を移したため、この確認は目標入力画面(target)を経由せずに決め手を変える形になる。
 *
 * 「アプリの終了・再開」は、src/test-utils/renderApp.ts の renderApp を使って本物の RootLayout を
 * 一度 cleanup() で完全にアンマウントし、もう一度 renderApp('/') で描画し直す(AsyncStorage は
 * クリアしない)ことで再現する。初回起動画面(index.tsx)は、未ログインの人は端末の確認が終わり
 * 最低1秒経ったら自動で次へ進む(9-0b。「はじめる」ボタンは無くなった)。この自動遷移は
 * resolveOnboardingResumeRoute で端末の一時保存から再開先を決めるため、本物の再開の仕組みを
 * そのまま使う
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

/**
 * 初回起動画面(ローディング画面)から自動で進むのを待つ(9-0b: 未ログインの人は、端末の確認が
 * 終わり最低1秒経ったら自動で進む。「はじめる」ボタンは無くなった)。再開先は端末の一時保存の
 * 内容次第(受験/資格の選択画面とは限らない)で変わるため、特定の画面を待たず、最低表示時間
 * (1秒)を確実に超える時間を進めてから、呼び出し側で再開先の画面を待つ。
 * 実時間の待ち(real timers)は本物の RootLayout を描画したこのテストでは進まなくなることがある
 * (実測。3-10・9-0b の調査)ため、画面を描画する前に偽の時計(fake timers。startApp・restartApp
 * 側で有効にする)に切り替えておき、この関数で進める。進め終えたら実時間の計測に戻す
 */
async function pressStart(): Promise<void> {
  await act(async () => { await jest.advanceTimersByTimeAsync(1500); });
  jest.useRealTimers();
}

/**
 * 初回起動画面を描画する(pressStart の最低表示時間(1秒)を実時間で待たずに進められるよう、
 * 描画の前に偽の時計に切り替える。9-0b の調査: 本物の RootLayout を描画したこのテストでは
 * 実時間の setTimeout が進まなくなることがある)
 */
async function startApp(url = '/'): Promise<void> {
  jest.useFakeTimers();
  await renderApp(url);
}

/** アプリの終了・再開を模す(本物の RootLayout を一度アンマウントし、もう一度描画し直す) */
async function restartApp(): Promise<void> {
  await cleanup();
  await startApp();
}

/** 受験ルート: 大学入力まで進め、偏差値 60.0/50.0・科目数3(初期値)で初めて概算の上限(1800)を見る */
async function startExamAndReachTargetHours(): Promise<void> {
  await startApp();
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

  // 9-0e: 概算のページを削除したため、偏差値の「次へ」ですぐ目標時間・試験日の画面へ進む
  await waitFor(() => screen.getByTestId('target-hours-input'));
  expect(screen.getByTestId('target-hours-input').props.value).toBe('1800');
}

/** 目標時間の画面から「戻る」で偏差値画面まで戻る(9-0e: 概算のページを削除したため1回で戻れる) */
async function backToDeviationFromTargetHours(): Promise<void> {
  await fireEvent.press(screen.getByTestId('target-back-button'));
  await waitFor(() => screen.getByTestId('target-deviation-input'));
}

describe('決め手を変えて目標入力画面を通らずに終了・再開(受験ルート。problem P-195。9-0e)', () => {
  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
  });

  it('偏差値を変えて終了・再開しても、書き換えていなければ新しい概算の上限になる', async () => {
    await startExamAndReachTargetHours();
    await backToDeviationFromTargetHours();

    // 偏差値を変える(60.0 → 70.0)。目標入力画面には一度も進まずアプリを終了する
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

    // 科目数を増やす(3→4)。目標入力画面には一度も進まずアプリを終了する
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

  it('欄を空にしてから偏差値を変えて終了・再開しても、空欄のまま(書き換えた扱い)', async () => {
    await startExamAndReachTargetHours();

    await fireEvent.changeText(screen.getByTestId('target-hours-input'), '');
    await waitFor(() => expect(screen.getByTestId('target-hours-input').props.value).toBe(''));

    await backToDeviationFromTargetHours();
    await fireEvent.changeText(screen.getByTestId('target-deviation-input'), '70.0');

    await restartApp();
    await pressStart();

    // 目標勉強時間が空欄(書き換えた扱い)のため、再開先は目標入力画面のまま。
    // 新しい偏差値(70.0)でも目標勉強時間への自動入力は起きない
    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('');
  });
});

describe('決め手を変えて目標入力画面を通らずに終了・再開(資格ルート。problem P-195。9-0e)', () => {
  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
  });

  it('資格を選び直した直後(目標入力画面を待たずに)終了・再開しても、新しい概算の上限になる', async () => {
    await startApp();
    await pressStart();

    await waitFor(() => screen.getByTestId('route-select-cert-button'));
    await fireEvent.press(screen.getByTestId('route-select-cert-button'));

    await waitFor(() => screen.getByTestId('cert-search-input'));
    await fireEvent.press(screen.getByTestId('cert-row-it-passport'));

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('100');

    // 戻って別の資格を選び直す
    await fireEvent.press(screen.getByTestId('target-back-button'));
    await waitFor(() => screen.getByTestId('cert-search-input'));
    // 資格を選ぶとすぐに目標入力画面へ push されるが、その画面を待たずにアプリを終了する
    await fireEvent.press(screen.getByTestId('cert-row-bookkeeping-2'));

    await restartApp();
    await pressStart();

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('500');
  });

  it('資格から「その他」に変えて(概算がそもそもない)終了・再開しても、空欄のまま', async () => {
    await startApp();
    await pressStart();

    await waitFor(() => screen.getByTestId('route-select-cert-button'));
    await fireEvent.press(screen.getByTestId('route-select-cert-button'));

    await waitFor(() => screen.getByTestId('cert-search-input'));
    await fireEvent.press(screen.getByTestId('cert-row-it-passport'));

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('100');

    await fireEvent.press(screen.getByTestId('target-back-button'));
    await waitFor(() => screen.getByTestId('cert-search-input'));
    await fireEvent.press(screen.getByTestId('cert-row-other'));

    await waitFor(() => screen.getByTestId('cert-other-name-input'));
    await fireEvent.changeText(screen.getByTestId('cert-other-name-input'), '〇〇検定');
    // 「その他」には概算がそもそもない。資格名を入れただけでアプリを終了する(「次へ」は押さない)

    await restartApp();
    await pressStart();

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('');
  });
});
