import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Keyboard, StyleSheet } from 'react-native';
import type { ReactTestRendererJSON } from 'react-test-renderer';

import StudySync from '../../../../modules/study-sync/src/StudySyncModule';
import * as firebaseConfig from '@/config/firebase';

import type { DateKey, HomeDailyResult, JudgementSession, RestSchedule } from '@shared/index';
import { STUDY_CHECK_INTERVAL_MS, SUBJECT_COUNT_RANGE } from '@shared/index';
import { act, cleanup, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';

import type { HomeData, HomeDataResult } from '@/features/home/homeDataRepository';
import type { ActiveGoalForEditing } from '@/features/goals/activeGoalRepository';
import { xLinkApi } from '@/features/xLink/xLinkApi';
import { loadLocalSessions, startLocalSession } from '@/features/timer/storage';
import { spacing } from '@/theme/spacing';

/**
 * 設定タブ(3-15 → 9-0f で縦2×横2の4つのボタンに変更。requirements 4-6「設定」, 4-7,
 * requirements 11「設定画面の修正」)の画面テスト。
 * 今まで home.test.tsx の「6-2a」「6-2b」にあった、ホームの編集ポップアップ経由のテストを
 * 設定タブ経由に書き換えて移した(編集の中身・文言・動き自体は変えていない。home.tsx の「次の目標を設定」
 * (試験日以降)に関わる目標そのものの変更の流れは home.test.tsx に残り、「目標そのものの変更」ボタン経由の
 * 流れは src/app/onboarding/__tests__/replacement.test.tsx に残る)。
 *
 * home.tsx が GoalEditPopup を直接保持しなくなったため、保存した内容がホームに反映されるかどうかは
 * 「設定タブで保存 → タイマー/ホームタブへ切り替える → 再取得で反映される」という、画面をまたいだ
 * 実際の遷移で確かめる(CLAUDE.md: router のモックで「呼ばれたこと」だけを確かめるテストにしない)。
 */
jest.mock('../../../../modules/study-sync/src/StudySyncModule');
jest.mock('@/features/deviceToken/useDeviceTokenSync', () => ({
  useDeviceTokenSync: jest.fn(),
}));
jest.mock('@/features/billing/subscriptionRepository', () => ({
  loadSubscriptionSession: jest.fn(async (uid: string) => ({
    uid, registered: true, xLinked: true, access: 'allowed' as const,
  })),
  subscribeSubscriptionAuth: jest.fn(() => jest.fn()),
}));
jest.mock('@/config/firebase', () => ({
  ...jest.requireActual<typeof import('@/config/firebase')>('@/config/firebase'),
  getCurrentUid: jest.fn(),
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
jest.mock('@/features/xLink/xLinkApi', () => ({
  xLinkApi: { getPending: jest.fn(async () => ({ pending: null })), begin: jest.fn(), complete: jest.fn(),
    confirm: jest.fn(), discard: jest.fn() },
}));
const mockGetXPending = jest.mocked(xLinkApi.getPending);
const mockLoadSettings = jest.fn();
const mockUpdateSettings = jest.fn();
jest.mock('@/features/settings/settingsRepository', () => ({ loadSettings: mockLoadSettings, updateSettings: mockUpdateSettings }));
const mockFetchHomeData = jest.fn();
const mockUpdateGoalNumbers = jest.fn();
jest.mock('@/features/goals/editGoalRepository', () => ({ updateGoalNumbers: mockUpdateGoalNumbers }));
jest.mock('@/features/home/homeDataRepository', () => ({
  fetchHomeData: mockFetchHomeData,
}));

const mockFetchDailyTargets = jest.fn(async () => ({ minDailyMinutes: 60, goalDailyMinutes: 120 }));
const mockFetchActiveGoalId = jest.fn();
const mockFetchActiveGoalForEditing = jest.fn<Promise<ActiveGoalForEditing | null>, []>();
jest.mock('@/features/goals/activeGoalRepository', () => ({
  fetchActiveGoalDailyTargets: mockFetchDailyTargets,
  fetchActiveGoalId: mockFetchActiveGoalId,
  fetchActiveGoalForEditing: mockFetchActiveGoalForEditing,
}));
const mockFetchCheckEnabled = jest.fn(async () => false);
jest.mock('@/features/timer/checkEnabledRepository', () => ({
  fetchCheckEnabled: mockFetchCheckEnabled,
}));
jest.mock('@/features/timer/studyEventSender', () => ({
  enqueueAndSendStudyEvent: jest.fn(async () => undefined),
  flushStudyEventQueue: jest.fn(async () => undefined),
}));
jest.mock('@/features/timer/lockscreenSync', () => ({
  notifyNativeMeasurementStart: jest.fn(async () => undefined),
  notifyNativeMeasurementStop: jest.fn(async () => undefined),
  addNativeConfirmation: jest.fn(async () => undefined),
  rememberCheckEnabledSetting: jest.fn(async () => undefined),
  reconcileWithLockscreen: jest.fn(async (sessions: unknown) => ({ sessions, changed: false })),
}));

beforeEach(() => {
  jest.mocked(firebaseConfig.getCurrentUid).mockReset().mockReturnValue('owner');
  jest.mocked(StudySync.isAccountOperationBlocked).mockReturnValue(false);
  jest.mocked(StudySync.getActiveSession).mockReturnValue(null);
});

afterEach(() => {
  jest.restoreAllMocks();
});

const GOAL_ID = 'goal-1';

/** ProgressBar の塗り(-fill)の幅を取り出す(src/components/__tests__/ProgressBar.test.tsx と同じ方法) */
function fillWidth(testID: string): unknown {
  const fill = screen.getByTestId(`${testID}-fill`);
  const style = Array.isArray(fill.props.style) ? Object.assign({}, ...fill.props.style) : fill.props.style;
  return style.width;
}

function okResult(overrides: {
  targetHours: number;
  startDate?: string;
  examDate?: string;
  dailyResults?: HomeDailyResult[];
  sessions?: JudgementSession[];
  notice?: HomeData['notice'];
}): HomeDataResult {
  return {
    status: 'ok',
    data: {
      goalId: GOAL_ID,
      goal: {
        startDate: (overrides.startDate ?? '2026-10-01') as DateKey,
        examDate: (overrides.examDate ?? '2026-10-20') as DateKey,
        targetHours: overrides.targetHours,
      },
      goalName: { type: 'exam' },
      dailyResults: overrides.dailyResults ?? [],
      sessions: overrides.sessions ?? [],
      notice: overrides.notice ?? null,
      restScheduleInvalid: false,
      showMediaRelinkNotice: false,
    },
  };
}

function dailyResult(
  date: string,
  studiedMinutes: number,
  metMin: boolean,
  metGoal: boolean,
): HomeDailyResult {
  return { date: date as DateKey, goalId: GOAL_ID, studiedMinutes, metMin, metGoal };
}

/** renderRouter の初期レンダリングを await act で包む(CLAUDE.md の決まり) */
async function renderSettingsRouter(): Promise<void> {
  await act(async () => {
    renderRouter('src/app', { initialUrl: '/settings' });
  });
}

it('設定タブは縦2×横2の4つのボタン(左上・右上・左下・右下)を表示し、キャンセルは置かない(requirements 11「設定画面の修正」)', async () => {
  mockFetchActiveGoalForEditing.mockResolvedValue(null);
  await renderSettingsRouter();
  await waitFor(() => screen.getByTestId('settings-screen'));
  // 並び(左上→右上→左下→右下)は IconTileButton の描画順(flexWrap: 'wrap' の row)で表す。
  // ここでは描画順そのものが左上から右下への読み順と一致することを確かめる
  const tileTestIds = ['settings-edit-numbers', 'settings-replace-goal', 'settings-open-settings', 'settings-open-contact'];
  const order = screen.getAllByRole('button')
    .map((button) => button.props.testID as string | undefined)
    .filter((testID): testID is string => tileTestIds.includes(testID ?? ''));
  expect(order).toEqual(tileTestIds);
  expect(screen.getByText('目標数値の変更')).toBeTruthy();
  expect(screen.getByText('目標そのものの変更')).toBeTruthy();
  expect(screen.getByText('設定')).toBeTruthy();
  // 9-0j: 「お問い合わせ・利用規約」→「お問い合わせ」(requirements 11「設定画面の修正」6)
  expect(screen.getByText('お問い合わせ')).toBeTruthy();
  expect(screen.queryByText('キャンセル')).toBeNull();
});

/**
 * react-native-svg の Svg は host component "RNSVGSvgView" になる(width・height を持つ)。
 * settingsIcons.test.tsx の collectByType と同じ方法で、画面(screen.toJSON())から拾う
 */
function collectByType(node: ReactTestRendererJSON | null, type: string): ReactTestRendererJSON[] {
  if (!node) return [];
  const self = node.type === type ? [node] : [];
  const children = (node.children ?? []).flatMap((child) =>
    typeof child === 'string' ? [] : collectByType(child, type));
  return [...self, ...children];
}

it('9-0j: 4つのボタンのアイコンの実際の大きさが150%の60になる(requirements 11「設定画面の修正」6)', async () => {
  mockFetchActiveGoalForEditing.mockResolvedValue(null);
  await renderSettingsRouter();
  await waitFor(() => screen.getByTestId('settings-screen'));
  // settingsIcons.tsx の本物のアイコン(Svg)が4つとも IconTileButton から渡される
  // ICON_SIZE(=60。40 の150%)で描かれていることを確かめる。各ボタンのまとまり
  // (${testID}-content)に絞って拾う(タブバー自身の Svg(下線等)を含めないため)
  const tileTestIds = ['settings-edit-numbers', 'settings-replace-goal', 'settings-open-settings', 'settings-open-contact'];
  tileTestIds.forEach((testID) => {
    const content = screen.getByTestId(`${testID}-content`);
    const svgs = collectByType(content.toJSON(), 'RNSVGSvgView');
    expect(svgs).toHaveLength(1);
    expect(svgs[0].props.width).toBe(60);
    expect(svgs[0].props.height).toBe(60);
  });
});

it('9-0j: 4つのボタンはアイコン・文字の並べ方(スタイル)が同じ(requirements 11「設定画面の修正」6)', async () => {
  mockFetchActiveGoalForEditing.mockResolvedValue(null);
  await renderSettingsRouter();
  await waitFor(() => screen.getByTestId('settings-screen'));
  const tileTestIds = ['settings-edit-numbers', 'settings-replace-goal', 'settings-open-settings', 'settings-open-contact'];
  // 外枠(正方形。aspectRatio・flexBasis)は4つとも同じ値であること
  const tileStyles = tileTestIds.map((testID) => {
    const flattened = StyleSheet.flatten(screen.getByTestId(testID).props.style) as Record<string, unknown>;
    const { flexBasis, aspectRatio } = flattened;
    return { flexBasis, aspectRatio };
  });
  expect(tileStyles[0]).toEqual({ flexBasis: '48%', aspectRatio: 1 });
  tileStyles.forEach((style) => expect(style).toEqual(tileStyles[0]));
  // アイコン・文字を実際に上下中央に置く内側のまとまり(styles.content)も4つとも同じ値であること。
  // aspectRatio を持つ外枠に直接 justifyContent を付けると上下の空白が同じにならない(実機測定で確認
  // 済み。IconTileButton.tsx のコメント参照)ため、内側の View を flex: 1 で広げてから中央に置く作り
  const contentStyles = tileTestIds.map((testID) => {
    const flattened = StyleSheet.flatten(screen.getByTestId(`${testID}-content`).props.style) as Record<string, unknown>;
    const { flex, alignSelf, alignItems, justifyContent, gap } = flattened;
    return { flex, alignSelf, alignItems, justifyContent, gap };
  });
  expect(contentStyles[0]).toEqual({ flex: 1, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', gap: spacing.sm });
  contentStyles.forEach((style) => expect(style).toEqual(contentStyles[0]));
});

it('「設定」ボタンを押すと設定のポップアップが開き、いちばん下にログアウト・アカウント削除がある(requirements 11)', async () => {
  mockFetchActiveGoalForEditing.mockResolvedValue(null);
  mockLoadSettings.mockResolvedValue({
    uid: 'owner', checkEnabled: true, xPostEnabled: false, achievementNoticeEnabled: true,
  });
  await renderSettingsRouter();
  await waitFor(() => screen.getByTestId('settings-screen'));
  await fireEvent.press(screen.getByTestId('settings-open-settings'));
  await waitFor(() => screen.getByTestId('settings-check-toggle'));
  expect(screen.getByTestId('settings-x-toggle')).toBeTruthy();
  expect(screen.getByTestId('settings-notice-toggle')).toBeTruthy();
  expect(screen.getByTestId('settings-subscription')).toBeTruthy();
  // 「いちばん下」: 保存・キャンセルより後ろに並ぶ(requirements 11「設定」)
  const popupButtonIds = ['settings-x-relink', 'settings-subscription', 'settings-save', 'settings-cancel', 'settings-logout', 'settings-delete-account'];
  const order = screen.getAllByRole('button')
    .map((button) => button.props.testID as string | undefined)
    .filter((testID): testID is string => popupButtonIds.includes(testID ?? ''));
  expect(order).toEqual(popupButtonIds);
  expect(screen.queryByTestId('settings-terms')).toBeNull();
  expect(screen.queryByTestId('settings-license')).toBeNull();
});

it('「お問い合わせ」ボタンを押すとポップアップが開き、見出しも「お問い合わせ」で4つのボタンがある(9-0j。requirements 11)', async () => {
  mockFetchActiveGoalForEditing.mockResolvedValue(null);
  await renderSettingsRouter();
  await waitFor(() => screen.getByTestId('settings-screen'));
  await fireEvent.press(screen.getByTestId('settings-open-contact'));
  await waitFor(() => screen.getByTestId('contact-popup'));
  // タイル(IconTileButton)・見出し(Text)・ポップアップ内の「お問い合わせ」ボタン(PrimaryButton)の
  // 3つが「お問い合わせ」になる
  expect(screen.getAllByText('お問い合わせ')).toHaveLength(3);
  expect(screen.getByText('利用規約')).toBeTruthy();
  expect(screen.getByText('プライバシーポリシー')).toBeTruthy();
  expect(screen.getByTestId('settings-contact')).toBeTruthy();
  expect(screen.getByText('ライセンス')).toBeTruthy();
  expect(screen.queryByTestId('settings-check-toggle')).toBeNull();
  await fireEvent.press(screen.getByTestId('contact-close'));
  await waitFor(() => expect(screen.queryByTestId('contact-popup')).toBeNull());
});

describe('6-2a GoalEditPopup through the settings tab(home から 3-15 で移設)', () => {
  const goalDocument = {
    type: 'exam' as const, university: '大学', targetDeviation: 60.1, currentDeviation: 50.1, subjectCount: 3,
    estimatedHours: { status: 'ok' as const, lowerHours: 900, upperHours: 1500 },
    targetHours: 10, examDate: '2026-10-20' as DateKey, startDate: '2026-10-01' as DateKey,
    status: 'active' as const, createdAt: 1, minDailyMinutes: 60, goalDailyMinutes: 120,
  };
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-10T10:00:00+09:00'));
    mockFetchActiveGoalForEditing.mockResolvedValue({ goalId: GOAL_ID, goal: goalDocument });
    mockFetchHomeData.mockResolvedValue(
      okResult({ targetHours: 10, dailyResults: [dailyResult('2026-10-05', 120, true, true)] }),
    );
    mockUpdateGoalNumbers.mockResolvedValue(undefined);
  });
  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
    jest.useRealTimers();
    jest.clearAllMocks();
    mockUpdateGoalNumbers.mockReset();
  });
  async function openEdit() {
    await renderSettingsRouter();
    await waitFor(() => expect(screen.getByTestId('settings-edit-numbers')).toBeEnabled());
    await fireEvent.press(screen.getByTestId('settings-edit-numbers'));
  }

  it('7-1c A: settings dirty blocks relink; cancel/reopen enters relink and explicitly returns home', async () => {
    mockLoadSettings.mockResolvedValue({
      uid: 'settings-test-user', checkEnabled: true, xPostEnabled: false, achievementNoticeEnabled: true,
    });
    jest.mocked(firebaseConfig.getCurrentUid).mockReturnValue('settings-test-user');
    await renderSettingsRouter();
    await waitFor(() => screen.getByTestId('settings-screen'));
    await fireEvent.press(screen.getByTestId('settings-open-settings'));
    await waitFor(() => expect(screen.getByTestId('settings-x-relink')).toBeEnabled());
    await fireEvent(screen.getByTestId('settings-check-toggle'), 'valueChange', false);
    await fireEvent.press(screen.getByTestId('settings-x-relink'));
    expect(screen.getByTestId('settings-x-relink-dirty')).toBeTruthy();
    expect(mockGetXPending).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('settings-cancel'));
    await fireEvent.press(screen.getByTestId('settings-open-settings'));
    await waitFor(() => expect(screen.getByTestId('settings-x-relink')).toBeEnabled());
    await fireEvent.press(screen.getByTestId('settings-x-relink'));
    await waitFor(() => expect(screen.getByTestId('x-link-home')).toBeTruthy());
    expect(screen.queryByTestId('settings-popup')).toBeNull();
    expect(mockGetXPending).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('x-link-home'));
    await waitFor(() => expect(screen.getByTestId('home-screen')).toBeTruthy());
    expect(mockUpdateSettings).not.toHaveBeenCalled();
  });

  it('目標勉強時間・目標偏差値・現在の偏差値それぞれに「完了」が出て、押すとキーボードを閉じる(3-9b・problem P-201)', async () => {
    const dismissSpy = jest.spyOn(Keyboard, 'dismiss').mockImplementation(() => {});
    await openEdit();

    await fireEvent.press(screen.getByTestId('edit-target-hours-done-button'));
    expect(dismissSpy).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('edit-target-deviation-done-button'));
    expect(dismissSpy).toHaveBeenCalledTimes(2);

    await fireEvent.press(screen.getByTestId('edit-current-deviation-done-button'));
    expect(dismissSpy).toHaveBeenCalledTimes(3);

    dismissSpy.mockRestore();
  });

  it('prefills all fields; cancel discards and reopens original values', async () => {
    await openEdit();
    expect(screen.getByTestId('edit-target-hours-input').props.value).toBe('10');
    expect(screen.getByTestId('edit-target-deviation-input').props.value).toBe('60.1');
    expect(screen.getByTestId('edit-current-deviation-input').props.value).toBe('50.1');
    expect(screen.getByTestId('edit-min-value').props.children).toBe('1時間0分');
    expect(screen.getByTestId('edit-goal-value').props.children).toBe('2時間0分');
    await fireEvent.changeText(screen.getByTestId('edit-target-hours-input'), '20');
    await fireEvent.press(screen.getByTestId('edit-subject-increment'));
    await fireEvent.press(screen.getByTestId('edit-cancel'));
    expect(screen.queryByTestId('goal-edit-popup')).toBeNull();
    expect(mockUpdateGoalNumbers).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('settings-edit-numbers'));
    expect(screen.getByTestId('edit-target-hours-input').props.value).toBe('10');
    expect(screen.getByTestId('edit-subject-value').props.children).toBe(3);
  });

  it('「1回の計測は最長16時間で自動で止まります」を時間の行の下に表示する(10-1f。requirements 12)', async () => {
    await openEdit();
    expect(screen.getByTestId('edit-time-limit-notice')).toHaveTextContent(
      '1回の計測は最長16時間で自動で止まります',
    );
  });

  it('受験科目数は範囲の端(1〜8)で増減ボタンが押せなくなる(9-3j・problem P-239)', async () => {
    await openEdit();
    expect(screen.getByTestId('edit-subject-value').props.children).toBe(3);
    expect(screen.getByTestId('edit-subject-decrement')).toBeEnabled();
    expect(screen.getByTestId('edit-subject-increment')).toBeEnabled();
    for (let i = 0; i < SUBJECT_COUNT_RANGE.max + 2; i += 1) {
      await fireEvent.press(screen.getByTestId('edit-subject-increment'));
    }
    expect(screen.getByTestId('edit-subject-value').props.children).toBe(SUBJECT_COUNT_RANGE.max);
    expect(screen.getByTestId('edit-subject-increment')).toBeDisabled();
    expect(screen.getByTestId('edit-subject-decrement')).toBeEnabled();
    for (let i = 0; i < SUBJECT_COUNT_RANGE.max + 2; i += 1) {
      await fireEvent.press(screen.getByTestId('edit-subject-decrement'));
    }
    expect(screen.getByTestId('edit-subject-value').props.children).toBe(SUBJECT_COUNT_RANGE.min);
    expect(screen.getByTestId('edit-subject-decrement')).toBeDisabled();
    expect(screen.getByTestId('edit-subject-increment')).toBeEnabled();
  });

  it('changes all fields, saves once, closes, and Home recalculates once it is refetched after a tab hop', async () => {
    await openEdit();
    await fireEvent.changeText(screen.getByTestId('edit-target-hours-input'), '20');
    await fireEvent.changeText(screen.getByTestId('edit-target-deviation-input'), '70.1');
    await fireEvent.changeText(screen.getByTestId('edit-current-deviation-input'), '55.1');
    await fireEvent.press(screen.getByTestId('edit-subject-increment'));
    expect(screen.getByTestId('edit-target-hours-input').props.value).toBe('20');
    await fireEvent.press(screen.getByTestId('edit-exam-date-open'));
    await fireEvent(screen.getByTestId('edit-exam-date-picker'), 'change', { type: 'set' }, new Date(2026, 9, 30));
    for (const field of ['min', 'goal']) {
      await fireEvent.press(screen.getByTestId(`edit-${field}-row`));
      await fireEvent(screen.getByTestId('edit-hour-picker'), 'valueChange', field === 'min' ? 2 : 3);
      await fireEvent(screen.getByTestId('edit-minute-picker'), 'valueChange', 10);
      await fireEvent.press(screen.getByTestId('edit-time-done'));
    }
    // 保存の成功後にホームへ戻ると最新を見せる(requirements 4-7「保存して閉じたらホームを再計算する」)。
    // 設定タブはホームと別画面になったため(3-15)、サーバーの最新値はホームタブへ戻ったときの
    // 再取得(home.tsx の useFocusEffect)で反映する(timer.tsx への反映(P-042)と同じ既存の仕組み)。
    mockFetchHomeData.mockResolvedValue(okResult({
      targetHours: 20, examDate: '2026-10-30', dailyResults: [dailyResult('2026-10-05', 120, true, true)],
    }));
    jest.mocked(Notifications.getAllScheduledNotificationsAsync).mockClear();
    await fireEvent.press(screen.getByTestId('edit-save'));
    await waitFor(() => expect(screen.queryByTestId('goal-edit-popup')).toBeNull());
    expect(mockUpdateGoalNumbers).toHaveBeenCalledTimes(1);
    expect(mockUpdateGoalNumbers).toHaveBeenCalledWith('goal-1', 'exam', {
      targetHoursText: '20', examDate: '2026-10-30', targetDeviationText: '70.1', currentDeviationText: '55.1',
      subjectCount: 4, minDailyMinutes: 130, goalDailyMinutes: 190, restWeekdays: [],
    }, expect.any(Number), undefined);
    // 最低勉強時間を変えて保存したら、達成・未達成の通知を予約し直す(9-1c。requirements 11
    // 「アプリのタイマーで...最低勉強時間を変えたとき」。refreshAchievementNotifications の配線を確かめる)
    await waitFor(() => expect(Notifications.getAllScheduledNotificationsAsync).toHaveBeenCalled());
    // 設定タブ自身も保存した値をすぐに保持する(再度開くと新しい値を表示する)。
    await fireEvent.press(screen.getByTestId('settings-edit-numbers'));
    expect(screen.getByTestId('edit-target-hours-input').props.value).toBe('20');
    await fireEvent.press(screen.getByTestId('edit-cancel'));

    await fireEvent.press(screen.getByText('ホーム'));
    await waitFor(() => expect(screen.getByTestId('home-percent-text')).toHaveTextContent('10.0%'));
    expect(screen.getByTestId('home-days-until-exam-text')).toHaveTextContent('受験まであと20日');
  });

  it('invalid input disables save, offline retains values and retries; deviation never auto changes hours', async () => {
    await openEdit();
    await fireEvent.changeText(screen.getByTestId('edit-target-deviation-input'), '75');
    expect(screen.getByTestId('edit-target-hours-input').props.value).toBe('10');
    await fireEvent.changeText(screen.getByTestId('edit-target-hours-input'), '0');
    expect(screen.getByTestId('edit-save')).toBeDisabled();
    await fireEvent.changeText(screen.getByTestId('edit-target-hours-input'), '20');
    mockUpdateGoalNumbers.mockRejectedValueOnce(new Error('offline'));
    await fireEvent.press(screen.getByTestId('edit-save'));
    await waitFor(() => expect(screen.getByText('通信できませんでした。電波の良い場所で再度お試しください')).toBeTruthy());
    expect(screen.getByTestId('edit-target-hours-input').props.value).toBe('20');
    await fireEvent.press(screen.getByTestId('edit-retry'));
    await waitFor(() => expect(screen.queryByTestId('goal-edit-popup')).toBeNull());
    expect(mockUpdateGoalNumbers).toHaveBeenCalledTimes(2);
  });

  it('save propagates new daily targets to the already-mounted timer on actual tab return (P-042)', async () => {
    await startLocalSession(Date.now() - 30 * 60000, 'edit-propagation', false, 'owner');
    await openEdit();
    await fireEvent.press(screen.getByTestId('edit-cancel'));
    await fireEvent.press(screen.getByText('タイマー'));
    await waitFor(() => expect(fillWidth('timer-min-progress-bar')).toBe('50%'));
    const timer = screen.getByTestId('timer-elapsed-text');
    await fireEvent.press(screen.getByText('設定'));
    await fireEvent.press(screen.getByTestId('settings-edit-numbers'));
    for (const field of ['min', 'goal']) {
      await fireEvent.press(screen.getByTestId(`edit-${field}-row`));
      await fireEvent(screen.getByTestId('edit-hour-picker'), 'valueChange', field === 'min' ? 2 : 4);
      await fireEvent.press(screen.getByTestId('edit-time-done'));
    }
    mockUpdateGoalNumbers.mockImplementationOnce(async (_id, _type, draft) => {
      mockFetchDailyTargets.mockResolvedValue({ minDailyMinutes: draft.minDailyMinutes, goalDailyMinutes: draft.goalDailyMinutes });
    });
    await fireEvent.press(screen.getByTestId('edit-save'));
    await waitFor(() => expect(screen.queryByTestId('goal-edit-popup')).toBeNull());
    await fireEvent.press(screen.getByText('タイマー'));
    await waitFor(() => expect(fillWidth('timer-min-progress-bar')).toBe('25%'));
    expect(fillWidth('timer-goal-progress-bar')).toBe('12.5%');
    expect(screen.getByTestId('timer-elapsed-text')).toBe(timer);
    expect(screen.getByTestId('timer-today-total-text').props.children).toBe('今日の勉強時間 0時間30分');
    mockFetchDailyTargets.mockResolvedValue({ minDailyMinutes: 60, goalDailyMinutes: 120 });
  });

  it('drum opening uses current values, same-value done confirms, clamps 0/16h and rejects effort below minimum', async () => {
    await openEdit();
    await fireEvent.press(screen.getByTestId('edit-min-row'));
    expect(screen.getByTestId('edit-hour-picker').props.selectedValue).toBe(1);
    expect(screen.getByTestId('edit-minute-picker').props.selectedValue).toBe(0);
    await fireEvent.press(screen.getByTestId('edit-time-done'));
    expect(screen.getByTestId('edit-min-value').props.children).toBe('1時間0分');
    await fireEvent.press(screen.getByTestId('edit-min-row'));
    await fireEvent(screen.getByTestId('edit-hour-picker'), 'valueChange', 0);
    expect(screen.getByTestId('edit-minute-picker').props.selectedValue).toBe(10);
    await fireEvent(screen.getByTestId('edit-hour-picker'), 'valueChange', 16);
    expect(screen.getByTestId('edit-minute-picker').props.selectedValue).toBe(0);
    await fireEvent.press(screen.getByTestId('edit-time-done'));
    expect(screen.getByTestId('edit-min-value').props.children).toBe('16時間0分');
    expect(screen.getByTestId('edit-save')).toBeDisabled();
  });

  it('keeps calendar prefill and disables save when chosen tomorrow becomes today in JST', async () => {
    await openEdit();
    await fireEvent.press(screen.getByTestId('edit-exam-date-open'));
    expect(screen.getByTestId('edit-exam-date-picker').props.value).toEqual(new Date(2026, 9, 20));
    await fireEvent(screen.getByTestId('edit-exam-date-picker'), 'change', { type: 'set' }, new Date(2026, 9, 11));
    expect(screen.getByTestId('edit-save')).not.toBeDisabled();
    jest.setSystemTime(new Date('2026-10-11T00:00:00+09:00'));
    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(screen.getByTestId('edit-save')).toBeDisabled();
    expect(mockUpdateGoalNumbers).not.toHaveBeenCalled();
  });

  it('cert hides exam fields', async () => {
    mockFetchActiveGoalForEditing.mockResolvedValue({ goalId: GOAL_ID, goal: {
      type: 'cert', certId: 'other', certOtherName: '資格',
      estimatedHours: null, targetHours: 10, examDate: '2026-10-20' as DateKey, startDate: '2026-10-01' as DateKey, status: 'active',
      createdAt: 1, minDailyMinutes: 60, goalDailyMinutes: 120,
    } });
    await openEdit();
    expect(screen.queryByTestId('edit-target-deviation-input')).toBeNull();
    expect(screen.queryByTestId('edit-subject-value')).toBeNull();
    await fireEvent.press(screen.getByTestId('edit-save'));
    await waitFor(() => expect(screen.queryByTestId('goal-edit-popup')).toBeNull());
    expect(mockUpdateGoalNumbers.mock.calls[0][1]).toBe('cert');
  });

  // 9-3g: 目標数値の変更での休みの曜日の選択(requirements 11「9-3 の詳しい仕様」615・626)
  describe('9-3g rest weekday picker', () => {
    it('opens prefilled with tomorrow\'s rest weekdays, toggles the notice, and forwards the change on save', async () => {
      mockFetchActiveGoalForEditing.mockResolvedValue({ goalId: GOAL_ID, goal: {
        ...goalDocument, restSchedule: [{ from: '2026-10-11', weekdays: [0, 6] }],
      } });
      await openEdit();
      expect(screen.getByTestId('edit-rest-weekday-0').props.accessibilityState).toEqual({ selected: true });
      expect(screen.getByTestId('edit-rest-weekday-6').props.accessibilityState).toEqual({ selected: true });
      expect(screen.getByTestId('edit-rest-weekday-1').props.accessibilityState).toEqual({ selected: false });
      expect(screen.queryByTestId('edit-rest-weekday-notice')).toBeNull();

      // 一度変えると文が出て、開いたときの値に戻すと消える
      await fireEvent.press(screen.getByTestId('edit-rest-weekday-1'));
      expect(screen.getByTestId('edit-rest-weekday-notice')).toBeTruthy();
      await fireEvent.press(screen.getByTestId('edit-rest-weekday-1'));
      expect(screen.queryByTestId('edit-rest-weekday-notice')).toBeNull();

      // 日曜の休みをやめる(土曜だけ休みにする)
      await fireEvent.press(screen.getByTestId('edit-rest-weekday-0'));
      expect(screen.getByTestId('edit-rest-weekday-notice')).toBeTruthy();
      jest.mocked(Notifications.getAllScheduledNotificationsAsync).mockClear();
      await fireEvent.press(screen.getByTestId('edit-save'));
      await waitFor(() => expect(screen.queryByTestId('goal-edit-popup')).toBeNull());
      expect(mockUpdateGoalNumbers).toHaveBeenCalledWith('goal-1', 'exam', expect.objectContaining({
        restWeekdays: [6],
      }), expect.any(Number), [{ from: '2026-10-11', weekdays: [0, 6] }]);
      // 休みの曜日だけを変えた保存でも、達成・未達成の通知を予約し直す(今の動きが保たれる)
      await waitFor(() => expect(Notifications.getAllScheduledNotificationsAsync).toHaveBeenCalled());
    });

    it('曜日を変えなければ restSchedule を書かない(他の数値だけ保存する)', async () => {
      mockFetchActiveGoalForEditing.mockResolvedValue({ goalId: GOAL_ID, goal: {
        ...goalDocument, restSchedule: [{ from: '2026-10-11', weekdays: [0] }],
      } });
      await openEdit();
      expect(screen.queryByTestId('edit-rest-weekday-notice')).toBeNull();
      await fireEvent.changeText(screen.getByTestId('edit-target-hours-input'), '20');
      await fireEvent.press(screen.getByTestId('edit-save'));
      await waitFor(() => expect(screen.queryByTestId('goal-edit-popup')).toBeNull());
      expect(mockUpdateGoalNumbers).toHaveBeenCalledWith('goal-1', 'exam', expect.objectContaining({
        targetHoursText: '20', restWeekdays: [0],
      }), expect.any(Number), [{ from: '2026-10-11', weekdays: [0] }]);
    });

    it('不正な restSchedule でも落ちず休みなしとして開き、曜日を変えると保存できないエラーを出す(9-3e の申し送り)', async () => {
      mockFetchActiveGoalForEditing.mockResolvedValue({ goalId: GOAL_ID, goal: {
        ...goalDocument, restSchedule: [{ from: '2026-10-11', weekdays: [7] }] as unknown as RestSchedule,
      } });
      await openEdit();
      expect(screen.getByTestId('edit-rest-weekday-0').props.accessibilityState).toEqual({ selected: false });
      await fireEvent.press(screen.getByTestId('edit-rest-weekday-0'));
      await fireEvent.press(screen.getByTestId('edit-save'));
      await waitFor(() => expect(screen.getByText('休みの曜日の設定を保存できませんでした。時間をおいて再度お試しください')).toBeTruthy());
      expect(mockUpdateGoalNumbers).not.toHaveBeenCalled();
      expect(screen.getByTestId('goal-edit-popup')).toBeTruthy();
    });
  });
});

describe('6-2b SettingsPopup through the settings tab(home から 3-15 で移設)', () => {
  let persisted: { uid: string; checkEnabled: boolean; xPostEnabled: boolean; achievementNoticeEnabled: boolean };
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-10-10T10:00:00+09:00'));
    persisted = { uid: 'owner', checkEnabled: false, xPostEnabled: false, achievementNoticeEnabled: true };
    mockFetchActiveGoalForEditing.mockResolvedValue({ goalId: GOAL_ID, goal: {
      type: 'cert', certId: 'other', certOtherName: '資格',
      estimatedHours: null, targetHours: 10, examDate: '2026-10-20' as DateKey, startDate: '2026-10-01' as DateKey, status: 'active',
      createdAt: 1, minDailyMinutes: 60, goalDailyMinutes: 120,
    } });
    mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10 }));
    mockLoadSettings.mockImplementation(async () => ({ ...persisted }));
    mockUpdateSettings.mockImplementation(async (uid, patch) => { persisted = { uid, ...patch }; });
    mockFetchCheckEnabled.mockImplementation(async () => persisted.checkEnabled);
  });
  afterEach(async () => {
    await cleanup();
    await AsyncStorage.clear();
    jest.useRealTimers();
    jest.clearAllMocks();
    mockFetchCheckEnabled.mockImplementation(async () => false);
  });
  async function openSettings() {
    await fireEvent.press(screen.getByTestId('settings-open-settings'));
    await waitFor(() => screen.getByTestId('settings-check-toggle'));
  }
  it('設定のキャンセルは破棄する。保存で閉じてタブを跨いでも保存値を再表示する', async () => {
    await renderSettingsRouter();
    await waitFor(() => screen.getByTestId('settings-screen'));
    expect(screen.getByText('目標数値の変更')).toBeTruthy();
    expect(screen.getByText('設定')).toBeTruthy();
    await openSettings();
    await fireEvent(screen.getByTestId('settings-x-toggle'), 'valueChange', true);
    await fireEvent.press(screen.getByTestId('settings-cancel'));
    expect(mockUpdateSettings).not.toHaveBeenCalled();
    await openSettings();
    expect(screen.getByTestId('settings-x-toggle').props.value).toBe(false);
    expect(screen.getByTestId('settings-notice-toggle').props.value).toBe(true);
    await fireEvent(screen.getByTestId('settings-x-toggle'), 'valueChange', true);
    await fireEvent(screen.getByTestId('settings-check-toggle'), 'valueChange', true);
    await fireEvent(screen.getByTestId('settings-notice-toggle'), 'valueChange', false);
    jest.mocked(Notifications.getAllScheduledNotificationsAsync).mockClear();
    await fireEvent.press(screen.getByTestId('settings-save'));
    await waitFor(() => expect(screen.queryByTestId('settings-popup')).toBeNull());
    expect(mockUpdateSettings).toHaveBeenCalledWith('owner', {
      checkEnabled: true, xPostEnabled: true, achievementNoticeEnabled: false,
    });
    // 「達成・未達成のお知らせ」を変えて保存したら、達成・未達成の通知を予約し直す
    // (9-1c。requirements 11「設定」。refreshAchievementNotifications の配線を確かめる)
    await waitFor(() => expect(Notifications.getAllScheduledNotificationsAsync).toHaveBeenCalled());
    await fireEvent.press(screen.getByText('タイマー'));
    await waitFor(() => screen.getByTestId('timer-toggle-button'));
    await fireEvent.press(screen.getByText('設定'));
    await waitFor(() => screen.getByTestId('settings-screen'));
    await openSettings();
    expect(screen.getByTestId('settings-check-toggle').props.value).toBe(true);
    expect(screen.getByTestId('settings-x-toggle').props.value).toBe(true);
    expect(screen.getByTestId('settings-notice-toggle').props.value).toBe(false);
  });
  it('settings saved during measurement retain active snapshot/history and apply only to the next start', async () => {
    await renderSettingsRouter();
    await waitFor(() => screen.getByTestId('settings-screen'));
    await fireEvent.press(screen.getByText('タイマー'));
    await waitFor(() => screen.getByTestId('timer-toggle-button'));
    await fireEvent.press(screen.getByTestId('timer-toggle-button'));
    await waitFor(() => screen.getByTestId('timer-status-text'));
    const before = await loadLocalSessions();
    expect(before[0].checkEnabled).toBe(false);
    await fireEvent.press(screen.getByText('設定'));
    await waitFor(() => screen.getByTestId('settings-screen'));
    await openSettings();
    await fireEvent(screen.getByTestId('settings-check-toggle'), 'valueChange', true);
    await fireEvent.press(screen.getByTestId('settings-save'));
    await waitFor(() => expect(screen.queryByTestId('settings-popup')).toBeNull());
    expect(await loadLocalSessions()).toEqual(before);
    await fireEvent.press(screen.getByText('タイマー'));
    await waitFor(() => screen.getByTestId('timer-status-text'));
    expect(await loadLocalSessions()).toEqual(before);
    await act(async () => { jest.advanceTimersByTime(1000); });
    await fireEvent.press(screen.getByTestId('timer-toggle-button'));
    await waitFor(() => expect(screen.queryByTestId('timer-status-text')).toBeNull());
    await fireEvent.press(screen.getByTestId('timer-toggle-button'));
    await waitFor(() => screen.getByTestId('timer-status-text'));
    const after = await loadLocalSessions();
    expect(after.find((session) => session.stopAt === null)?.checkEnabled).toBe(true);
    expect(after.find((session) => session.sessionId === before[0].sessionId)?.checkEnabled).toBe(false);
    expect(after.find((session) => session.sessionId === before[0].sessionId)?.confirmations).toEqual(before[0].confirmations);
  });
});

it('設定タブでも「勉強中？」の確認が重なって出る(requirements 4-6, 3-15)', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date('2026-10-10T10:00:00+09:00'));
  mockFetchCheckEnabled.mockResolvedValue(true);
  mockFetchActiveGoalForEditing.mockResolvedValue(null);
  mockFetchHomeData.mockResolvedValue(okResult({ targetHours: 10 }));
  try {
    await renderSettingsRouter();
    await waitFor(() => screen.getByTestId('settings-screen'));
    await fireEvent.press(screen.getByText('タイマー'));
    await waitFor(() => screen.getByTestId('timer-toggle-button'));
    await fireEvent.press(screen.getByTestId('timer-toggle-button'));
    await waitFor(() => screen.getByTestId('timer-status-text'));
    await fireEvent.press(screen.getByText('設定'));
    await waitFor(() => screen.getByTestId('settings-screen'));

    await act(async () => { jest.advanceTimersByTime(STUDY_CHECK_INTERVAL_MS); });

    await waitFor(() => screen.getByTestId('study-check-overlay'));
    await fireEvent.press(screen.getByTestId('study-check-confirm-button'));
    await waitFor(() => expect(screen.queryByTestId('study-check-overlay')).toBeNull());
  } finally {
    await cleanup();
    await AsyncStorage.clear();
    jest.useRealTimers();
    jest.clearAllMocks();
    mockFetchCheckEnabled.mockImplementation(async () => false);
  }
});
