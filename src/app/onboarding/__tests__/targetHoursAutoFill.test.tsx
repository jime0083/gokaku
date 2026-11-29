import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, cleanup, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';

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
 * 概算の決め手(受験: 偏差値・科目数、資格: 選んだ資格)を戻って変えた場合の目標勉強時間の
 * 自動入れ直し(requirements 4-2 の 5, 2026-10-09 決定)を、実際のナビゲーション(renderRouter)で確認する。
 * renderRouter の呼び出しは act で包む必要がある(backNavigation.test.tsx と同じ理由)
 */
async function renderOnboardingRouter(initialUrl: string): Promise<void> {
  await act(async () => {
    renderRouter('src/app', { initialUrl });
  });
}

describe('目標勉強時間の自動入れ直し(受験ルート。renderRouter)', () => {
  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
  });

  it('戻って偏差値を変えると、書き換えていなければ新しい概算の上限に置き換わる', async () => {
    await renderOnboardingRouter('/onboarding');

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

    // 戻って偏差値を変える(60.0 → 70.0)
    await fireEvent.press(screen.getByTestId('target-back-button'));
    await waitFor(() => screen.getByTestId('estimate-range-text'));
    await fireEvent.press(screen.getByTestId('estimate-back-button'));

    await waitFor(() => screen.getByTestId('target-deviation-input'));
    await fireEvent.changeText(screen.getByTestId('target-deviation-input'), '70.0');
    await fireEvent.press(screen.getByTestId('deviation-next-button'));

    await waitFor(() => screen.getByTestId('estimate-range-text'));
    expect(screen.getByTestId('estimate-range-text').props.children.join('')).toBe('約2,430〜4,050時間');
    await fireEvent.press(screen.getByTestId('estimate-next-button'));

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('4050');
  });

  it('目標勉強時間を自分で書き換えてから戻って偏差値を変えても、書き換えた値が残る', async () => {
    await renderOnboardingRouter('/onboarding');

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

    // 自分で書き換える
    await fireEvent.changeText(screen.getByTestId('target-hours-input'), '1234');
    await waitFor(() => expect(screen.getByTestId('target-hours-input').props.value).toBe('1234'));

    // 戻って偏差値を変える(60.0 → 70.0)
    await fireEvent.press(screen.getByTestId('target-back-button'));
    await waitFor(() => screen.getByTestId('estimate-range-text'));
    await fireEvent.press(screen.getByTestId('estimate-back-button'));

    await waitFor(() => screen.getByTestId('target-deviation-input'));
    await fireEvent.changeText(screen.getByTestId('target-deviation-input'), '70.0');
    await fireEvent.press(screen.getByTestId('deviation-next-button'));

    await waitFor(() => screen.getByTestId('estimate-range-text'));
    await fireEvent.press(screen.getByTestId('estimate-next-button'));

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('1234');
  });
});

describe('目標勉強時間の自動入れ直し(資格ルート。renderRouter)', () => {
  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
  });

  it('戻って資格を選び直すと、新しい概算の上限に置き換わる', async () => {
    await renderOnboardingRouter('/onboarding');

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
    await fireEvent.press(screen.getByTestId('cert-row-bookkeeping-2'));

    await waitFor(() => screen.getByTestId('cert-estimate-amount-text'));
    expect(screen.getByTestId('cert-estimate-amount-text')).toHaveTextContent('約350〜500時間');
    await fireEvent.press(screen.getByTestId('cert-estimate-next-button'));

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('500');
  });

  it('資格から「その他」に変えると、自動で入っていた目標勉強時間は空欄に戻る', async () => {
    await renderOnboardingRouter('/onboarding');

    await waitFor(() => screen.getByTestId('route-select-cert-button'));
    await fireEvent.press(screen.getByTestId('route-select-cert-button'));

    await waitFor(() => screen.getByTestId('cert-search-input'));
    await fireEvent.press(screen.getByTestId('cert-row-it-passport'));

    await waitFor(() => screen.getByTestId('cert-estimate-amount-text'));
    await fireEvent.press(screen.getByTestId('cert-estimate-back-button'));

    await waitFor(() => screen.getByTestId('cert-search-input'));
    await fireEvent.press(screen.getByTestId('cert-row-other'));

    await waitFor(() => screen.getByTestId('cert-other-name-input'));
    await fireEvent.changeText(screen.getByTestId('cert-other-name-input'), '〇〇検定');
    await fireEvent.press(screen.getByTestId('cert-select-next-button'));

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('');
  });
});

/**
 * 目標勉強時間の欄を空にしても概算の上限が入り直さないこと(problem P-192・P-085、3-E2E-4)。
 * 概算の画面から「次へ」(push)で目標時間の画面へ進むと、Stack に概算の画面がマウントされたまま残る。
 * その状態で、利用者が欄を1文字ずつ消して空にし、打ち直したときの値を確認する
 */
async function eraseOneByOne(testID: string): Promise<void> {
  const current = String(screen.getByTestId(testID).props.value);
  for (let length = current.length - 1; length >= 0; length -= 1) {
    await fireEvent.changeText(screen.getByTestId(testID), current.slice(0, length));
  }
}

async function typeOneByOne(testID: string, text: string): Promise<void> {
  for (let length = 1; length <= text.length; length += 1) {
    await fireEvent.changeText(screen.getByTestId(testID), text.slice(0, length));
  }
}

async function goToExamTargetFromStart(): Promise<void> {
  await renderOnboardingRouter('/onboarding');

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

async function goToCertTargetFromStart(): Promise<void> {
  await renderOnboardingRouter('/onboarding');

  await waitFor(() => screen.getByTestId('route-select-cert-button'));
  await fireEvent.press(screen.getByTestId('route-select-cert-button'));

  await waitFor(() => screen.getByTestId('cert-search-input'));
  await fireEvent.press(screen.getByTestId('cert-row-bookkeeping-2'));

  await waitFor(() => screen.getByTestId('cert-estimate-amount-text'));
  await fireEvent.press(screen.getByTestId('cert-estimate-next-button'));

  await waitFor(() => screen.getByTestId('target-hours-input'));
  expect(screen.getByTestId('target-hours-input').props.value).toBe('500');
}

describe('目標勉強時間の欄を空にしたとき(受験ルート。概算の画面が Stack に残った状態。P-192)', () => {
  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
  });

  it('欄を空にしても上限が入り直さず、打ち直した値のままになる', async () => {
    await goToExamTargetFromStart();
    // 概算の画面が裏でマウントされたまま(Stack で前の画面が残る状態)であること
    expect(screen.getByTestId('estimate-range-text', { includeHiddenElements: true })).toBeTruthy();

    await eraseOneByOne('target-hours-input');
    expect(screen.getByTestId('target-hours-input').props.value).toBe('');

    await typeOneByOne('target-hours-input', '500');
    expect(screen.getByTestId('target-hours-input').props.value).toBe('500');
  });

  it('欄を空にしてから戻って偏差値を変えても、空欄のまま(書き換えた扱い)', async () => {
    await goToExamTargetFromStart();

    await eraseOneByOne('target-hours-input');
    expect(screen.getByTestId('target-hours-input').props.value).toBe('');

    await fireEvent.press(screen.getByTestId('target-back-button'));
    await waitFor(() => screen.getByTestId('estimate-range-text'));
    await fireEvent.press(screen.getByTestId('estimate-back-button'));

    await waitFor(() => screen.getByTestId('target-deviation-input'));
    await fireEvent.changeText(screen.getByTestId('target-deviation-input'), '70.0');
    await fireEvent.press(screen.getByTestId('deviation-next-button'));

    await waitFor(() => screen.getByTestId('estimate-range-text'));
    expect(screen.getByTestId('estimate-range-text').props.children.join('')).toBe('約2,430〜4,050時間');
    await fireEvent.press(screen.getByTestId('estimate-next-button'));

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('');
  });

  it('戻って科目数を変えると、書き換えていなければ新しい上限に置き換わる', async () => {
    await goToExamTargetFromStart();

    await fireEvent.press(screen.getByTestId('target-back-button'));
    await waitFor(() => screen.getByTestId('estimate-range-text'));
    await fireEvent.press(screen.getByTestId('estimate-back-button'));

    await waitFor(() => screen.getByTestId('subject-count-increment-button'));
    await fireEvent.press(screen.getByTestId('subject-count-increment-button'));
    await fireEvent.press(screen.getByTestId('deviation-next-button'));

    // 4科目、50.0→60.0: 上限 10×50×4×1.2 = 2,400(mokuhyo.txt 2)
    await waitFor(() => screen.getByTestId('estimate-range-text'));
    expect(screen.getByTestId('estimate-range-text').props.children.join('')).toBe('約1,440〜2,400時間');
    await fireEvent.press(screen.getByTestId('estimate-next-button'));

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('2400');
  });
});

describe('目標勉強時間の欄を空にしたとき(資格ルート。概算の画面が Stack に残った状態。P-192)', () => {
  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
  });

  it('欄を空にしても上限が入り直さず、打ち直した値のままになる', async () => {
    await goToCertTargetFromStart();
    expect(screen.getByTestId('cert-estimate-amount-text', { includeHiddenElements: true })).toBeTruthy();

    await eraseOneByOne('target-hours-input');
    expect(screen.getByTestId('target-hours-input').props.value).toBe('');

    await typeOneByOne('target-hours-input', '300');
    expect(screen.getByTestId('target-hours-input').props.value).toBe('300');
  });

  it('欄を空にしてから戻って資格を選び直しても、空欄のまま(書き換えた扱い)', async () => {
    await goToCertTargetFromStart();

    await eraseOneByOne('target-hours-input');
    expect(screen.getByTestId('target-hours-input').props.value).toBe('');

    await fireEvent.press(screen.getByTestId('target-back-button'));
    await waitFor(() => screen.getByTestId('cert-estimate-amount-text'));
    await fireEvent.press(screen.getByTestId('cert-estimate-back-button'));

    await waitFor(() => screen.getByTestId('cert-search-input'));
    await fireEvent.press(screen.getByTestId('cert-row-it-passport'));

    await waitFor(() => screen.getByTestId('cert-estimate-amount-text'));
    expect(screen.getByTestId('cert-estimate-amount-text')).toHaveTextContent('約100時間');
    await fireEvent.press(screen.getByTestId('cert-estimate-next-button'));

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('');
  });

  it('自分で書き換えてから戻って資格を選び直しても、書き換えた値が残る', async () => {
    await goToCertTargetFromStart();

    await fireEvent.changeText(screen.getByTestId('target-hours-input'), '420');
    await waitFor(() => expect(screen.getByTestId('target-hours-input').props.value).toBe('420'));

    await fireEvent.press(screen.getByTestId('target-back-button'));
    await waitFor(() => screen.getByTestId('cert-estimate-amount-text'));
    await fireEvent.press(screen.getByTestId('cert-estimate-back-button'));

    await waitFor(() => screen.getByTestId('cert-search-input'));
    await fireEvent.press(screen.getByTestId('cert-row-it-passport'));

    await waitFor(() => screen.getByTestId('cert-estimate-amount-text'));
    await fireEvent.press(screen.getByTestId('cert-estimate-next-button'));

    await waitFor(() => screen.getByTestId('target-hours-input'));
    expect(screen.getByTestId('target-hours-input').props.value).toBe('420');
  });
});
