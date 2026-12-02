import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  act, cleanup, fireEvent, renderRouter, screen, waitFor,
} from 'expo-router/testing-library';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, Pressable, Text, TextInput, type AppStateStatus } from 'react-native';

import StudySync from '../../../../modules/study-sync/src/StudySyncModule';
import RootLayout from '@/app/_layout';
import LaunchScreen from '@/app/index';
import XLinkScreen from '@/app/x-link';
import { loadRelinkIntent, saveRelinkIntent } from '@/features/xLink/relinkIntentStorage';
import { xLinkApi, type XLinkPending } from '@/features/xLink/xLinkApi';
import * as PrimaryButtonModule from '@/components/PrimaryButton';
import { getCurrentUid, signOutCurrentUser } from '@/config/firebase';
import {
  AppleSignInCancelledError,
  AppleSignInFailedError,
  AppleSignInNetworkError,
  signInWithApple,
} from '@/features/account/appleSignIn';
import { createAccountRegistrationCheckDeps } from '@/features/account/accountRegistrationCheckDeps';
import { ensureDeviceToken } from '@/features/deviceToken/ensureDeviceToken';
import { loadGoalReplacement } from '@/features/onboarding/replacementStorage';
import { loadOnboardingDraft } from '@/features/onboarding/storage';
import { INITIAL_ONBOARDING_DRAFT } from '@/features/onboarding/types';

import { recoverStartupPurchases } from '../recoverPendingPurchases';
import { useRegistrationPaywallHold, useSubscriptionAccess } from '../SubscriptionBoundary';
import {
  loadSubscriptionSession, subscribeSubscriptionAuth,
} from '../subscriptionRepository';

jest.mock('@/features/xLink/xLinkApi', () => ({
  xLinkApi: { getPending: jest.fn() },
}));
jest.mock('@/features/xLink/openXAuthorization', () => ({ openXAuthorization: jest.fn() }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'MockIonicons' }));
jest.mock('@/features/xLink/relinkIntentStorage', () => ({
  loadRelinkIntent: jest.fn(async () => false),
  saveRelinkIntent: jest.fn(async () => {}),
  clearRelinkIntent: jest.fn(async () => {}),
}));

jest.mock('@/config/firebase', () => ({
  getCurrentUid: jest.fn(),
  signOutCurrentUser: jest.fn(),
  assertProductionFirebaseConfigured: jest.fn(),
}));
jest.mock('@/features/deviceToken/useDeviceTokenSync', () => ({ useDeviceTokenSync: jest.fn() }));
jest.mock('@/features/deviceToken/ensureDeviceToken', () => ({ ensureDeviceToken: jest.fn() }));
// 初回起動画面のログインがネイティブ側の消去(problem P-196。3-7e)を呼ぶため、他の
// StudySyncModule を使う画面テストと同じく手動モックに差し替える
jest.mock('../../../../modules/study-sync/src/StudySyncModule');
jest.mock('@/features/onboarding/replacementStorage', () => ({ loadGoalReplacement: jest.fn() }));
jest.mock('@/features/onboarding/storage', () => ({ loadOnboardingDraft: jest.fn() }));
// signInWithApple だけを置き換え、エラークラスは本物のまま使う(instanceof の一致を保つため)
jest.mock('@/features/account/appleSignIn', () => ({
  ...jest.requireActual('@/features/account/appleSignIn'),
  signInWithApple: jest.fn(),
}));
jest.mock('@/features/account/accountRegistrationCheckDeps', () => ({
  createAccountRegistrationCheckDeps: jest.fn(),
}));
jest.mock('../subscriptionRepository', () => ({
  loadSubscriptionSession: jest.fn(),
  subscribeSubscriptionAuth: jest.fn(),
}));
jest.mock('../recoverPendingPurchases', () => ({ recoverStartupPurchases: jest.fn() }));
jest.mock('@/features/account/AccountActionBoundary', () => ({
  AccountActionBoundary: ({ children }: { children: ReactNode }) => children,
  useAccountActions: () => {
    const { useSyncExternalStore } = jest.requireActual<typeof import('react')>('react');
    return useSyncExternalStore(mockSubscribeAccount, () => mockAccount);
  },
}));

const NOW = 1_792_550_000_000;
const UID = 'subscription-user-a';
const initialAppState = AppState.currentState;
const mockAccountListeners = new Set<() => void>();
let mockReady = true;
let mockAccount = { ready: true, isReady: () => mockReady, request: jest.fn() };
function mockSubscribeAccount(listener: () => void) {
  mockAccountListeners.add(listener);
  return () => { mockAccountListeners.delete(listener); };
}

type Session = Awaited<ReturnType<typeof loadSubscriptionSession>>;
const authListeners = new Set<(uid: string | null) => void>();
const appListeners = new Set<(status: AppStateStatus) => void>();
const purchaseFailure = jest.fn();
let result: ReturnType<typeof renderRouter> | undefined;
// 3-5b-2: checkAccountRegistration はそのまま使い、これだけを差し替える
const readActiveGoalId = jest.fn<Promise<string | null>, [string]>();

/**
 * uid を切り替え、authListeners(subscribeSubscriptionAuth)にも通知する。
 * 本物の signInWithApple は Firebase Auth の現在のユーザーを変え、それが
 * onAuthStateChanged で SubscriptionBoundary に伝わる。ここではその2段を1つの関数で模す
 */
function switchAuthUid(uid: string | null) {
  jest.mocked(getCurrentUid).mockReturnValue(uid);
  for (const listener of authListeners) listener(uid);
}

function session(overrides: Partial<Session> = {}): Session {
  return { uid: UID, registered: true, xLinked: true, access: 'allowed', ...overrides };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function Paywall() {
  const { afterPurchase } = useSubscriptionAccess();
  return <>
    <Text>paywall</Text>
    <Pressable testID="purchase-completed" onPress={() => {
      void afterPurchase().catch(purchaseFailure);
    }}>
      <Text>server verified and finished</Text>
    </Pressable>
  </>;
}

function Timer() {
  const [value, setValue] = useState('');
  return <TextInput testID="timer-input" value={value} onChangeText={setValue} />;
}

/** pace.tsx と同じ使い方で「登録の処理中」の印を付け、画面が外れたら外す(problem P-189) */
function RegistrationPace() {
  const hold = useRegistrationPaywallHold();
  const release = useRef<(() => void) | null>(null);
  useEffect(() => () => { release.current?.(); }, []);
  return <>
    <Text>replacement pace</Text>
    <Pressable testID="hold-registration" onPress={() => {
      release.current?.();
      release.current = hold();
    }}>
      <Text>hold</Text>
    </Pressable>
  </>;
}

function RelinkMode() {
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  return <Text testID="relink-mode">{mode ?? 'initial'}</Text>;
}

async function open(url = '/', realX = false) {
  await act(async () => {
    result = renderRouter({
      _layout: RootLayout,
      index: LaunchScreen,
      '(tabs)/home': () => <Text>home</Text>,
      timer: Timer,
      paywall: Paywall,
      'x-link': realX ? () => <><RelinkMode /><XLinkScreen /></> : () => <Pressable testID="x-completed" onPress={() => {
        router.replace('/(tabs)/home');
      }}><Text>x-link</Text></Pressable>,
      'onboarding/index': () => <Text>onboarding</Text>,
      'onboarding/pace': RegistrationPace,
    }, { initialUrl: url });
  });
}

async function settled(path: string) {
  await waitFor(() => expect(result?.getPathname()).toBe(path));
  await waitFor(() => expect(screen.queryByTestId('subscription-guard')).toBeNull());
}

async function appState(status: AppStateStatus) {
  await act(async () => {
    AppState.currentState = status;
    for (const listener of appListeners) listener(status);
  });
}

async function accountReady(ready: boolean) {
  await act(async () => {
    mockReady = ready;
    mockAccount = { ...mockAccount, ready };
    for (const listener of mockAccountListeners) listener();
  });
}

beforeEach(() => {
  result = undefined;
  jest.mocked(loadRelinkIntent).mockReset().mockResolvedValue(false);
  jest.mocked(saveRelinkIntent).mockReset().mockResolvedValue(undefined);
  jest.mocked(xLinkApi.getPending).mockReset().mockResolvedValue({ pending: null });
  mockReady = true;
  mockAccount = { ready: true, isReady: () => mockReady, request: jest.fn() };
  mockAccountListeners.clear();
  authListeners.clear();
  appListeners.clear();
  purchaseFailure.mockReset();
  AppState.currentState = 'active';
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  jest.mocked(getCurrentUid).mockReset().mockReturnValue(UID);
  jest.mocked(loadGoalReplacement).mockReset().mockResolvedValue(null);
  jest.mocked(loadSubscriptionSession).mockReset().mockResolvedValue(session());
  // 3-5b-2: 初回起動画面からの Sign in with Apple の既定値(各テストで上書きする)
  jest.mocked(signInWithApple).mockReset();
  readActiveGoalId.mockReset();
  jest.mocked(createAccountRegistrationCheckDeps).mockReset()
    .mockReturnValue({ readActiveGoalId });
  // ネイティブ側の消去(problem P-196。3-7e)の既定値は成功(各テストで上書きする)
  jest.mocked(StudySync.purgeForeignAccountData).mockReset().mockResolvedValue(undefined);
  jest.mocked(ensureDeviceToken).mockReset().mockResolvedValue(undefined);
  jest.mocked(signOutCurrentUser).mockReset().mockImplementation(async (expectedUid: string) => {
    if (getCurrentUid() !== expectedUid) return;
    switchAuthUid(null);
  });
  // 通常ケースはApple処理を保留し、canonical表示が待たされないことも確認。
  jest.mocked(recoverStartupPurchases).mockReset()
    .mockImplementation(() => new Promise<void>(() => {}));
  jest.mocked(subscribeSubscriptionAuth).mockReset().mockImplementation((listener) => {
    authListeners.add(listener);
    return () => { authListeners.delete(listener); };
  });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, listener) => {
    if (event === 'change') appListeners.add(listener);
    return { remove: () => { appListeners.delete(listener); } };
  });
});

afterEach(async () => {
  await cleanup();
  authListeners.clear();
  appListeners.clear();
  mockAccountListeners.clear();
  AppState.currentState = initialAppState;
  jest.restoreAllMocks();
});

it.each([
  { url: '/', xLinked: true, destination: '/home' },
  { url: '/paywall', xLinked: false, destination: '/x-link' },
])('起動 $url xLinked=$xLinked → $destination', async ({ url, xLinked, destination }) => {
  jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ xLinked }));
  const inspection = deferred<Awaited<ReturnType<typeof loadGoalReplacement>>>();
  if (url === '/') {
    jest.mocked(loadGoalReplacement).mockReturnValueOnce(inspection.promise);
    jest.mocked(recoverStartupPurchases).mockResolvedValue(undefined);
  }
  await open(url);
  if (url === '/') {
    await waitFor(() => expect(loadGoalReplacement).toHaveBeenCalledTimes(1));
    expect(result?.getPathname()).toBe('/');
    expect(screen.getByTestId('subscription-guard')).toBeTruthy();
    expect(screen.getByTestId('onboarding-start-button', {
      includeHiddenElements: true,
    })).toBeDisabled();
    await act(async () => { inspection.resolve(null); });
  }
  await settled(destination);
  expect(loadGoalReplacement).toHaveBeenCalledTimes(url === '/' ? 1 : 0);
  expect(loadSubscriptionSession).toHaveBeenCalledWith(UID, NOW);
  if (!xLinked) {
    // サーバー更新後、既存x-link画面がhomeへ進んでも古い値で戻さない。
    await fireEvent.press(screen.getByTestId('x-completed'));
    await settled('/home');
  }
});

it('未ログインは既存launchを維持して契約・購入確認を呼ばない', async () => {
  jest.mocked(getCurrentUid).mockReturnValue(null);
  await open();
  await settled('/');
  expect(screen.getByTestId('onboarding-start-button')).toBeEnabled();
  expect(loadSubscriptionSession).not.toHaveBeenCalled();
  expect(recoverStartupPurchases).not.toHaveBeenCalled();
});

it('未登録のlockedはonboardingを維持し、launchへの戻りも妨げない', async () => {
  jest.mocked(loadSubscriptionSession).mockResolvedValue(session({
    registered: false, access: 'locked', xLinked: false,
  }));
  await open('/onboarding');
  await settled('/onboarding');
  await act(async () => { router.replace('/'); });
  await settled('/');
});

it('登録済みexpiredは別ルート・戻る・onboardingからpaywallへ戻す', async () => {
  jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ access: 'locked' }));
  await open('/timer');
  await settled('/paywall');
  await act(async () => { router.push('/timer'); });
  await settled('/paywall');
  await act(async () => { router.back(); });
  await settled('/paywall');
  await act(async () => { router.replace('/onboarding'); });
  await settled('/paywall');
});

it('復帰確認中は同一Viewで操作/読み上げを遮断しtimerの入力を保持する', async () => {
  await open('/timer');
  await settled('/timer');
  await fireEvent.changeText(screen.getByTestId('timer-input'), 'running');
  const pending = deferred<Session>();
  jest.mocked(loadSubscriptionSession).mockReturnValueOnce(pending.promise);
  await appState('background');
  await appState('active');
  expect(screen.getByText('契約状態を確認中...')).toBeTruthy();
  const content = screen.getByTestId('subscription-content', { includeHiddenElements: true });
  expect(content.props.pointerEvents).toBe('none');
  expect(content.props.accessibilityElementsHidden).toBe(true);
  expect(content.props.importantForAccessibility).toBe('no-hide-descendants');
  expect(screen.getByTestId('timer-input', { includeHiddenElements: true }).props.value).toBe('running');
  await act(async () => { pending.resolve(session()); });
  await settled('/timer');
  expect(screen.getByTestId('timer-input').props.value).toBe('running');
  expect(loadSubscriptionSession).toHaveBeenCalledTimes(2);
  expect(recoverStartupPurchases).toHaveBeenCalledTimes(1);
});

it('backgroundで起動読取を無効化し、古いallowedでは解除/遷移しない', async () => {
  const old = deferred<Session>();
  jest.mocked(loadSubscriptionSession).mockReturnValueOnce(old.promise);
  await open();
  await appState('background');
  await act(async () => { old.resolve(session()); });
  expect(result?.getPathname()).toBe('/');
  expect(screen.getByTestId('subscription-guard')).toBeTruthy();
  jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ access: 'locked' }));
  await appState('active');
  await settled('/paywall');
});

it('UID変更後は前UIDの契約応答・Launch再開結果を採用しない', async () => {
  const old = deferred<Session>();
  const next = deferred<Session>();
  const oldDraft = deferred<Awaited<ReturnType<typeof loadGoalReplacement>>>();
  const nextDraft = deferred<Awaited<ReturnType<typeof loadGoalReplacement>>>();
  jest.mocked(loadSubscriptionSession)
    .mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
  jest.mocked(loadGoalReplacement)
    .mockReturnValueOnce(oldDraft.promise).mockReturnValueOnce(nextDraft.promise);
  await open();
  await waitFor(() => expect(loadGoalReplacement).toHaveBeenCalledTimes(1));
  await act(async () => {
    jest.mocked(getCurrentUid).mockReturnValue('subscription-user-b');
    for (const listener of authListeners) listener('subscription-user-b');
  });
  await waitFor(() => expect(loadGoalReplacement).toHaveBeenCalledTimes(2));
  await act(async () => {
    old.resolve(session());
    oldDraft.resolve({
      uid: UID, expectedGoalId: 'old-goal', committedGoalId: 'committed',
      draft: INITIAL_ONBOARDING_DRAFT,
    });
    next.resolve(session({ uid: 'subscription-user-b' }));
  });
  expect(result?.getPathname()).toBe('/');
  expect(screen.getByTestId('subscription-guard')).toBeTruthy();
  expect(screen.getByTestId('onboarding-start-button', {
    includeHiddenElements: true,
  })).toBeDisabled();
  await act(async () => { nextDraft.resolve(null); });
  await settled('/home');
  expect(loadGoalReplacement).toHaveBeenNthCalledWith(1, UID);
  expect(loadGoalReplacement).toHaveBeenNthCalledWith(2, 'subscription-user-b');
});

it.each([
  { xLinked: true, destination: '/home' },
  { xLinked: false, destination: '/x-link' },
])('afterPurchaseはcanonicalを再読込して $destination へ進む', async ({ xLinked, destination }) => {
  jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ access: 'locked' }));
  await open('/paywall');
  await settled('/paywall');
  jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ xLinked }));
  await fireEvent.press(screen.getByTestId('purchase-completed'));
  await settled(destination);
  expect(loadSubscriptionSession).toHaveBeenCalledTimes(2);
  expect(purchaseFailure).not.toHaveBeenCalled();
});

it('afterPurchaseの読取失敗は内部エラーを渡さず現在のpaywallを維持する', async () => {
  jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ access: 'locked' }));
  await open('/paywall');
  await settled('/paywall');
  jest.mocked(loadSubscriptionSession).mockRejectedValueOnce(new Error('internal SDK failure'));
  await fireEvent.press(screen.getByTestId('purchase-completed'));
  await waitFor(() => expect(purchaseFailure).toHaveBeenCalledTimes(1));
  expect(purchaseFailure.mock.calls[0][0].message).toBe(
    '購入の確認ができませんでした。通信状況を確認して「購入の復元」をお試しください',
  );
  await settled('/paywall');
});

it('CP待機中はlookupせず、旧ownerの契約応答・再開報告でも解除しない', async () => {
  mockReady = false;
  mockAccount = { ...mockAccount, ready: false };
  await open();
  expect(loadSubscriptionSession).not.toHaveBeenCalled();
  expect(loadGoalReplacement).not.toHaveBeenCalled();
  const pending = deferred<Session>();
  const oldDraft = deferred<Awaited<ReturnType<typeof loadGoalReplacement>>>();
  jest.mocked(loadSubscriptionSession).mockReturnValueOnce(pending.promise);
  jest.mocked(loadGoalReplacement).mockReturnValueOnce(oldDraft.promise);
  await accountReady(true);
  await waitFor(() => expect(loadSubscriptionSession).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(loadGoalReplacement).toHaveBeenCalledTimes(1));
  await accountReady(false);
  await act(async () => {
    pending.resolve(session());
    oldDraft.resolve({
      uid: UID, expectedGoalId: 'old-goal', committedGoalId: 'committed',
      draft: INITIAL_ONBOARDING_DRAFT,
    });
  });
  expect(result?.getPathname()).toBe('/');
  expect(screen.getByTestId('subscription-guard')).toBeTruthy();
  expect(screen.getByTestId('onboarding-start-button', {
    includeHiddenElements: true,
  })).toBeDisabled();
  await accountReady(true);
  await settled('/home');
  expect(loadGoalReplacement).toHaveBeenCalledTimes(2);
});

it('初回rootはUID別目標変更draftを既存helperで再開しonboardingを維持する', async () => {
  jest.mocked(loadGoalReplacement).mockResolvedValue({
    uid: UID, expectedGoalId: 'old-goal', draft: INITIAL_ONBOARDING_DRAFT,
  });
  await open();
  await settled('/onboarding');
  expect(loadGoalReplacement).toHaveBeenCalledWith(UID);
  expect(loadGoalReplacement).toHaveBeenCalledTimes(1);
  await appState('background');
  await appState('active');
  await settled('/onboarding');
  expect(loadGoalReplacement).toHaveBeenCalledTimes(1);
});

it('起動購入確認を待たずcanonicalを表示し、完了後はcanonicalを再読込する', async () => {
  const recovery = deferred<void>();
  jest.mocked(recoverStartupPurchases).mockReturnValue(recovery.promise);
  jest.mocked(loadSubscriptionSession)
    .mockResolvedValueOnce(session({ access: 'locked' }))
    .mockResolvedValue(session());
  await open();
  await settled('/paywall');
  expect(recoverStartupPurchases).toHaveBeenCalledWith(UID);
  expect(loadSubscriptionSession).toHaveBeenCalledTimes(1);
  await act(async () => { recovery.resolve(undefined); });
  await settled('/home');
  expect(loadSubscriptionSession).toHaveBeenCalledTimes(2);
});

it.each([
  { access: 'allowed' as const, destination: '/timer' },
  { access: 'locked' as const, destination: '/paywall' },
])(
  'P116 起動確認の途中で外部リンクがrootから別画面へ移したら、復元(recoverStartupPurchases)完了を待たずその画面の通常確認に切り替わる($access)',
  async ({ access, destination }) => {
    const inspectionPending = deferred<Awaited<ReturnType<typeof loadGoalReplacement>>>();
    const recoveryPending = deferred<void>();
    jest.mocked(loadGoalReplacement).mockReturnValueOnce(inspectionPending.promise);
    jest.mocked(recoverStartupPurchases).mockReturnValue(recoveryPending.promise);
    jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ access }));
    await open('/');
    await waitFor(() => expect(loadSubscriptionSession).toHaveBeenCalledTimes(1));
    // Launchのinspectionは保留中(=waitForLaunch=true)のまま、外部リンクでtimerへ強制遷移する。
    expect(screen.getByTestId('subscription-guard')).toBeTruthy();
    await act(async () => { router.replace('/timer'); });
    // 復元(recoverStartupPurchases)はまだ未完了。root向けのwaitForLaunchに引きずられず、
    // 移動先画面の通常確認(読込済みsessionの反映)としてguardが消えるべき。
    await waitFor(() => expect(result?.getPathname()).toBe(destination));
    await waitFor(() => expect(screen.queryByTestId('subscription-guard')).toBeNull());
    if (destination === '/timer') expect(screen.getByTestId('timer-input')).toBeTruthy();
    expect(recoverStartupPurchases).toHaveBeenCalledTimes(1);
    // Launchはアンマウント済みのため、遅れて解決してもreportLaunchInspectionは状態に反映されない。
    await act(async () => { inspectionPending.resolve(null); });
    await waitFor(() => expect(screen.queryByTestId('subscription-guard')).toBeNull());
  },
);

it('P116 起動確認の途中で別画面へ移った直後の再確認が失敗したら、復元を待たず通信エラーを表示する', async () => {
  const inspectionPending = deferred<Awaited<ReturnType<typeof loadGoalReplacement>>>();
  const recoveryPending = deferred<void>();
  jest.mocked(loadGoalReplacement).mockReturnValueOnce(inspectionPending.promise);
  jest.mocked(recoverStartupPurchases).mockReturnValue(recoveryPending.promise);
  jest.mocked(loadSubscriptionSession)
    .mockResolvedValueOnce(session())
    .mockRejectedValueOnce(new Error('network down'));
  await open('/');
  await waitFor(() => expect(loadSubscriptionSession).toHaveBeenCalledTimes(1));
  expect(screen.getByTestId('subscription-guard')).toBeTruthy();
  await act(async () => { router.replace('/timer'); });
  await waitFor(() => expect(loadSubscriptionSession).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByText('通信できませんでした。電波の良い場所で再度お試しください')).toBeTruthy());
  expect(screen.getByTestId('subscription-retry')).toBeTruthy();
  expect(recoverStartupPurchases).toHaveBeenCalledTimes(1);
});

it('復帰確認は古い起動購入確認を無効化し、復帰で購入確認を再実行しない', async () => {
  const recovery = deferred<void>();
  jest.mocked(recoverStartupPurchases).mockReturnValue(recovery.promise);
  await open();
  await settled('/home');
  jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ access: 'locked' }));
  await appState('background');
  await appState('active');
  await settled('/paywall');
  await act(async () => { recovery.resolve(undefined); });
  expect(loadSubscriptionSession).toHaveBeenCalledTimes(2);
  await appState('background');
  await appState('active');
  await settled('/paywall');
  expect(loadSubscriptionSession).toHaveBeenCalledTimes(3);
  expect(recoverStartupPurchases).toHaveBeenCalledTimes(1);
});

it.each([
  { replacement: null, destination: '/home', xLinked: true },
  { replacement: null, destination: '/x-link', xLinked: false },
  {
    replacement: { uid: UID, expectedGoalId: 'old', draft: INITIAL_ONBOARDING_DRAFT },
    destination: '/onboarding', xLinked: true,
  },
  {
    replacement: {
      uid: UID, expectedGoalId: 'old', committedGoalId: 'new',
      draft: INITIAL_ONBOARDING_DRAFT,
    },
    destination: '/onboarding/pace', xLinked: true,
  },
])('P107 読込失敗→再試行は $destination へ進む', async ({
  replacement, destination, xLinked,
}) => {
  const retry = deferred<Awaited<ReturnType<typeof loadGoalReplacement>>>();
  jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ xLinked }));
  jest.mocked(loadGoalReplacement)
    .mockRejectedValueOnce(new Error('storage read failed'))
    .mockReturnValueOnce(retry.promise);
  // P099と同様、実部品を描画したまま公開onPressを取得する。
  let retryOnPress: (() => void) | undefined;
  const ActualPrimaryButton = PrimaryButtonModule.PrimaryButton;
  const buttonSpy = jest.spyOn(PrimaryButtonModule, 'PrimaryButton')
    .mockImplementation((props) => {
      if (props.testID === 'launch-inspection-retry') retryOnPress = props.onPress;
      return <ActualPrimaryButton {...props} />;
    });
  try {
    await open();
    await waitFor(() => expect(screen.getByText('再開データを読み込めませんでした')).toBeTruthy());
    expect(result?.getPathname()).toBe('/');
    expect(screen.getByTestId('onboarding-start-button', {
      includeHiddenElements: true,
    })).toBeDisabled();
    // 同じ描画のハンドラが連続で呼ばれても、同期的に重複を排除する。
    const press = retryOnPress;
    expect(press).toEqual(expect.any(Function));
    if (!press) throw new Error('Retry button handler was not captured');
    await act(async () => { press(); press(); });
    expect(loadGoalReplacement).toHaveBeenCalledTimes(2);
    expect(result?.getPathname()).toBe('/');
    expect(screen.getByTestId('subscription-guard')).toBeTruthy();
    await act(async () => { retry.resolve(replacement); });
    await settled(destination);
    expect(loadGoalReplacement).toHaveBeenNthCalledWith(2, UID);
  } finally {
    buttonSpy.mockRestore();
  }
});

it('P107 再試行も失敗したらデータなしと扱わず、再度明示的に試せる', async () => {
  jest.mocked(loadGoalReplacement)
    .mockRejectedValueOnce(new Error('first'))
    .mockRejectedValueOnce(new Error('second'))
    .mockResolvedValueOnce(null);
  await open();
  await waitFor(() => expect(screen.getByTestId('launch-inspection-retry')).toBeTruthy());
  await fireEvent.press(screen.getByTestId('launch-inspection-retry'));
  await waitFor(() => expect(loadGoalReplacement).toHaveBeenCalledTimes(2));
  expect(screen.getByText('再開データを読み込めませんでした')).toBeTruthy();
  expect(result?.getPathname()).toBe('/');
  await fireEvent.press(screen.getByTestId('launch-inspection-retry'));
  await settled('/home');
});

it('P107 未登録でも読込失敗を表示し、成功まで開始できない', async () => {
  jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ registered: false }));
  jest.mocked(loadGoalReplacement).mockRejectedValueOnce(new Error('storage'));
  await open();
  await waitFor(() => expect(screen.getByTestId('launch-inspection-retry')).toBeTruthy());
  expect(result?.getPathname()).toBe('/');
  await fireEvent.press(screen.getByTestId('launch-inspection-retry'));
  await settled('/');
  expect(screen.getByTestId('onboarding-start-button')).toBeEnabled();
});

it.each(['startup', 'foreground'] as const)(
  'P110 %sの期限切れでも再開読込失敗は停止し、再試行成功後paywallへ進む',
  async (timing) => {
    const retry = deferred<Awaited<ReturnType<typeof loadGoalReplacement>>>();
    jest.mocked(loadSubscriptionSession).mockResolvedValue(session({
      access: timing === 'startup' ? 'locked' : 'allowed',
    }));
    jest.mocked(loadGoalReplacement)
      .mockRejectedValueOnce(new Error('storage'))
      .mockReturnValueOnce(retry.promise);
    await open();
    await waitFor(() => expect(screen.getByText('再開データを読み込めませんでした')).toBeTruthy());
    if (timing === 'foreground') {
      jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ access: 'locked' }));
      await appState('background');
      await appState('active');
      await waitFor(() => expect(loadSubscriptionSession).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(screen.getByText('再開データを読み込めませんでした')).toBeTruthy());
    }
    expect(result?.getPathname()).toBe('/');
    expect(screen.getByTestId('subscription-guard')).toBeTruthy();
    const content = screen.getByTestId('subscription-content', { includeHiddenElements: true });
    expect(content.props.pointerEvents).toBe('none');
    expect(content.props.accessibilityElementsHidden).toBe(true);
    expect(content.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(screen.getByTestId('onboarding-start-button', {
      includeHiddenElements: true,
    })).toBeDisabled();
    expect(loadGoalReplacement).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('launch-inspection-retry'));
    expect(loadGoalReplacement).toHaveBeenCalledTimes(2);
    expect(result?.getPathname()).toBe('/');
    expect(screen.getByTestId('subscription-guard')).toBeTruthy();
    expect(screen.getByTestId('subscription-content', {
      includeHiddenElements: true,
    }).props.pointerEvents).toBe('none');
    await act(async () => {
      retry.resolve({
        uid: UID, expectedGoalId: 'old', committedGoalId: 'new',
        draft: INITIAL_ONBOARDING_DRAFT,
      });
    });
    await settled('/paywall');
    expect(screen.queryByText('再開データを読み込めませんでした')).toBeNull();
    expect(loadGoalReplacement).toHaveBeenCalledTimes(2);
  },
);

it.each([
  { access: 'locked' as const, destination: '/paywall' },
  { access: 'allowed' as const, destination: '/onboarding/pace' },
])('P107 再試行成功は最新契約$accessと合流する', async ({ access, destination }) => {
  const retry = deferred<Awaited<ReturnType<typeof loadGoalReplacement>>>();
  const latest = deferred<Session>();
  jest.mocked(loadGoalReplacement)
    .mockRejectedValueOnce(new Error('storage'))
    .mockReturnValueOnce(retry.promise);
  await open();
  await waitFor(() => expect(screen.getByTestId('launch-inspection-retry')).toBeTruthy());
  await fireEvent.press(screen.getByTestId('launch-inspection-retry'));
  jest.mocked(loadSubscriptionSession).mockReturnValueOnce(latest.promise);
  await appState('background');
  await appState('active');
  await act(async () => {
    retry.resolve({
      uid: UID, expectedGoalId: 'old', committedGoalId: 'new',
      draft: INITIAL_ONBOARDING_DRAFT,
    });
  });
  expect(result?.getPathname()).toBe('/');
  expect(screen.getByTestId('subscription-guard')).toBeTruthy();
  await act(async () => { latest.resolve(session({ access })); });
  await settled(destination);
});

it.each(['uid', 'owner', 'unmount'] as const)(
  'P107 %s更新前の再試行応答は新しい試行へ通知しない',
  async (change) => {
    const stale = deferred<Awaited<ReturnType<typeof loadGoalReplacement>>>();
    const current = deferred<Awaited<ReturnType<typeof loadGoalReplacement>>>();
    jest.mocked(loadGoalReplacement)
      .mockRejectedValueOnce(new Error('first'))
      .mockReturnValueOnce(stale.promise)
      .mockReturnValueOnce(current.promise);
    await open();
    await waitFor(() => expect(screen.getByTestId('launch-inspection-retry')).toBeTruthy());
    await fireEvent.press(screen.getByTestId('launch-inspection-retry'));
    if (change === 'uid') {
      jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ uid: 'next-user' }));
      await act(async () => {
        jest.mocked(getCurrentUid).mockReturnValue('next-user');
        for (const listener of authListeners) listener('next-user');
      });
    } else if (change === 'owner') {
      await accountReady(false);
      await accountReady(true);
    } else {
      await act(async () => { router.replace('/timer'); });
      await waitFor(() => expect(result?.getPathname()).toBe('/timer'));
      await act(async () => { router.replace('/'); });
    }
    await waitFor(() => expect(loadGoalReplacement).toHaveBeenCalledTimes(3));
    await act(async () => { stale.reject(new Error('obsolete failure')); });
    expect(screen.queryByText('再開データを読み込めませんでした')).toBeNull();
    expect(result?.getPathname()).toBe('/');
    expect(screen.getByTestId('subscription-guard')).toBeTruthy();
    await act(async () => { current.resolve(null); });
    await settled('/home');
  },
);

it('P107 unmount前の同UID/ownerの成功応答も新しい試行に混ぜない', async () => {
  const stale = deferred<Awaited<ReturnType<typeof loadGoalReplacement>>>();
  const current = deferred<Awaited<ReturnType<typeof loadGoalReplacement>>>();
  jest.mocked(loadGoalReplacement)
    .mockReturnValueOnce(stale.promise).mockReturnValueOnce(current.promise);
  await open();
  await waitFor(() => expect(loadGoalReplacement).toHaveBeenCalledTimes(1));
  await act(async () => { router.replace('/timer'); });
  await waitFor(() => expect(result?.getPathname()).toBe('/timer'));
  await act(async () => { router.replace('/'); });
  await waitFor(() => expect(loadGoalReplacement).toHaveBeenCalledTimes(2));
  await act(async () => {
    stale.resolve({
      uid: UID, expectedGoalId: 'old', committedGoalId: 'new',
      draft: INITIAL_ONBOARDING_DRAFT,
    });
  });
  expect(result?.getPathname()).toBe('/');
  expect(screen.getByTestId('subscription-guard')).toBeTruthy();
  await act(async () => { current.resolve(null); });
  await settled('/home');
});

it.each([
  { registered: true, access: 'allowed' as const, destination: '/x-link' },
  { registered: true, access: 'locked' as const, destination: '/paywall' },
  { registered: false, access: 'allowed' as const, destination: '/' },
  { registered: false, access: 'locked' as const, destination: '/' },
])('B2 intent filter registered=$registered access=$access', async ({ registered, access, destination }) => {
  jest.mocked(loadRelinkIntent).mockResolvedValue(true);
  jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ registered, access }));
  jest.mocked(recoverStartupPurchases).mockResolvedValue(undefined);
  await open('/', true);
  await settled(destination);
  expect(loadRelinkIntent).toHaveBeenCalledTimes(1);
  expect(loadRelinkIntent).toHaveBeenCalledWith(UID);
  if (destination === '/x-link') {
    expect(screen.getByTestId('relink-mode')).toHaveTextContent('relink');
    await waitFor(() => expect(screen.getByTestId('x-link-start')).toBeEnabled());
    expect(saveRelinkIntent).toHaveBeenCalledWith(UID);
  } else {
    expect(xLinkApi.getPending).not.toHaveBeenCalled();
  }
});

it.each([true, false])('B2 real Launch restores relink pending=$hasPending', async (hasPending) => {
  const pending: XLinkPending = {
    candidateId: 'relink-candidate', expiresAt: NOW + 60000,
    profile: { id: 'x-user', username: 'resume_account', profileImageUrl: null },
  };
  jest.mocked(loadRelinkIntent).mockResolvedValue(true);
  jest.mocked(xLinkApi.getPending).mockResolvedValue({ pending: hasPending ? pending : null });
  await open('/', true);
  await settled('/x-link');
  expect(screen.getByTestId('relink-mode')).toHaveTextContent('relink');
  await waitFor(() => expect(screen.getByTestId(
    hasPending ? 'x-link-use-account' : 'x-link-start',
  )).toBeEnabled());
  if (hasPending) expect(screen.getByText('@resume_account')).toBeTruthy();
  expect(loadGoalReplacement).toHaveBeenCalledTimes(1);
  expect(loadRelinkIntent).toHaveBeenCalledTimes(1);
  expect(xLinkApi.getPending).toHaveBeenCalledTimes(1);
});

it('B2 goal replacement takes priority without reading relink intent', async () => {
  jest.mocked(loadRelinkIntent).mockResolvedValue(true);
  jest.mocked(loadGoalReplacement).mockResolvedValue({
    uid: UID, expectedGoalId: 'old', committedGoalId: 'new', draft: INITIAL_ONBOARDING_DRAFT,
  });
  await open('/', true);
  await settled('/onboarding/pace');
  expect(loadRelinkIntent).not.toHaveBeenCalled();
  expect(xLinkApi.getPending).not.toHaveBeenCalled();
});

it('B2 no intent never queries server pending at root', async () => {
  await open('/', true);
  await settled('/home');
  expect(loadRelinkIntent).toHaveBeenCalledTimes(1);
  expect(xLinkApi.getPending).not.toHaveBeenCalled();
});

it('B2 logged-out Launch does not read intent', async () => {
  jest.mocked(getCurrentUid).mockReturnValue(null);
  await open('/', true);
  await settled('/');
  expect(loadRelinkIntent).not.toHaveBeenCalled();
  expect(xLinkApi.getPending).not.toHaveBeenCalled();
});

it.each(['allowed', 'locked'] as const)('B2 intent failure blocks %s until successful retry', async (access) => {
  jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ access }));
  jest.mocked(loadRelinkIntent).mockRejectedValueOnce(new Error('unknown-data'));
  await open('/', true);
  await waitFor(() => expect(screen.getByTestId('launch-inspection-retry')).toBeTruthy());
  expect(result?.getPathname()).toBe('/');
  expect(screen.getByTestId('subscription-guard')).toBeTruthy();
  expect(xLinkApi.getPending).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('launch-inspection-retry'));
  await settled(access === 'allowed' ? '/home' : '/paywall');
  expect(loadRelinkIntent).toHaveBeenCalledTimes(2);
});

it.each(['uid', 'owner', 'unmount'] as const)('B2 stale %s intent lookup cannot publish resume', async (change) => {
  const stale = deferred<boolean>();
  const current = deferred<boolean>();
  jest.mocked(loadRelinkIntent).mockReturnValueOnce(stale.promise).mockReturnValueOnce(current.promise);
  await open('/', true);
  await waitFor(() => expect(loadRelinkIntent).toHaveBeenCalledTimes(1));
  if (change === 'uid') {
    jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ uid: 'next-user' }));
    await act(async () => {
      jest.mocked(getCurrentUid).mockReturnValue('next-user');
      for (const listener of authListeners) listener('next-user');
    });
  } else if (change === 'owner') {
    await accountReady(false);
    await accountReady(true);
  } else {
    await act(async () => { router.replace('/timer'); });
    await waitFor(() => expect(result?.getPathname()).toBe('/timer'));
    await act(async () => { router.replace('/'); });
  }
  await waitFor(() => expect(loadRelinkIntent).toHaveBeenCalledTimes(2));
  await act(async () => { stale.resolve(true); });
  expect(result?.getPathname()).toBe('/');
  expect(screen.getByTestId('subscription-guard')).toBeTruthy();
  expect(xLinkApi.getPending).not.toHaveBeenCalled();
  await act(async () => { current.resolve(false); });
  await settled('/home');
});

describe('3-5b-2 初回起動画面の Apple ログイン導線', () => {
  /**
   * 本物の signInWithApple は Firebase Auth の現在のユーザーを切り替え、それが
   * authListeners(subscribeSubscriptionAuth)に伝わる。switchAuthUid をその場で呼ぶことで
   * ログイン成功を模す(キャンセル・失敗・通信不可では uid を変えない)
   */
  function mockAppleLoginSuccess(uid: string) {
    jest.mocked(signInWithApple).mockImplementation(async () => {
      switchAuthUid(uid);
      return { uid };
    });
  }

  it('登録済み・有効契約の既存ユーザーはホームへ進み、デバイストークンを発行する', async () => {
    const appleUid = 'apple-returning-allowed';
    jest.mocked(getCurrentUid).mockReturnValue(null);
    await open();
    await settled('/');

    readActiveGoalId.mockResolvedValue('goal-apple-allowed');
    jest.mocked(loadSubscriptionSession).mockResolvedValue(
      session({ uid: appleUid, registered: true, access: 'allowed', xLinked: true }),
    );
    mockAppleLoginSuccess(appleUid);

    await fireEvent.press(screen.getByTestId('apple-signin-button'));
    await settled('/home');

    expect(readActiveGoalId).toHaveBeenCalledWith(appleUid);
    expect(ensureDeviceToken).toHaveBeenCalledTimes(1);
    expect(signOutCurrentUser).not.toHaveBeenCalled();
    expect(screen.queryByTestId('apple-signin-message')).toBeNull();
  });

  it('ログイン時に他アカウント・legacy の端末の記録を使う前に消し、本人の記録は残す(3-7。problem P-179・P-194)', async () => {
    const appleUid = 'apple-returning-purge';
    const foreignUid = 'other-account-on-device';
    jest.mocked(getCurrentUid).mockReturnValue(null);
    await open();
    await settled('/');

    try {
      await AsyncStorage.setItem('timer:sessions:v1', JSON.stringify([
        { uid: foreignUid, sessionId: 'foreign-s', startAt: 1, stopAt: 2, checkEnabled: true, confirmations: [] },
        // UID の無い legacy(f2ed71a より前の形)
        { sessionId: 'legacy-s', startAt: 3, stopAt: 4, checkEnabled: true, confirmations: [] },
        { uid: appleUid, sessionId: 'own-s', startAt: 5, stopAt: 6, checkEnabled: true, confirmations: [] },
      ]));
      await AsyncStorage.setItem('deviceToken:meta:v1', JSON.stringify({ uid: foreignUid, expiresAt: 999 }));

      readActiveGoalId.mockResolvedValue('goal-apple-purge');
      jest.mocked(loadSubscriptionSession).mockResolvedValue(
        session({ uid: appleUid, registered: true, access: 'allowed', xLinked: true }),
      );
      mockAppleLoginSuccess(appleUid);

      await fireEvent.press(screen.getByTestId('apple-signin-button'));
      await settled('/home');

      const storedSessions = JSON.parse((await AsyncStorage.getItem('timer:sessions:v1'))!);
      expect(storedSessions).toEqual([
        { uid: appleUid, sessionId: 'own-s', startAt: 5, stopAt: 6, checkEnabled: true, confirmations: [] },
      ]);
      expect(await AsyncStorage.getItem('deviceToken:meta:v1')).toBeNull();
      // JS の消去と同じ地点で、ネイティブ側(App Group・Keychain・通知・ライブアクティビティ)の
      // 消去(problem P-196。3-7e)も、ログイン直後に確定した uid で1回だけ呼ばれる
      expect(StudySync.purgeForeignAccountData).toHaveBeenCalledTimes(1);
      expect(StudySync.purgeForeignAccountData).toHaveBeenCalledWith(appleUid);
    } finally {
      await AsyncStorage.clear();
    }
  });

  it('ネイティブ側の消去(problem P-196。3-7e)に失敗したら、通信エラーの文言を表示してログアウトし、再試行できる', async () => {
    const appleUid = 'apple-native-purge-failed';
    jest.mocked(getCurrentUid).mockReturnValue(null);
    await open();
    await settled('/');

    readActiveGoalId.mockResolvedValue('goal-apple-native-purge-failed');
    jest.mocked(loadSubscriptionSession).mockResolvedValue(
      session({ uid: appleUid, registered: true, access: 'allowed', xLinked: true }),
    );
    mockAppleLoginSuccess(appleUid);
    jest.mocked(StudySync.purgeForeignAccountData).mockRejectedValueOnce(new Error('native-purge-failed'));

    await fireEvent.press(screen.getByTestId('apple-signin-button'));
    await waitFor(() => expect(screen.getByTestId('apple-signin-message')).toHaveTextContent(
      '通信できませんでした。電波の良い場所で再度お試しください',
    ));
    expect(signOutCurrentUser).toHaveBeenCalledWith(appleUid);
    expect(ensureDeviceToken).not.toHaveBeenCalled();
    await settled('/');
    expect(getCurrentUid()).toBeNull();

    // 再試行(2回目)は成功する
    jest.mocked(StudySync.purgeForeignAccountData).mockResolvedValueOnce(undefined);
    await fireEvent.press(screen.getByTestId('apple-signin-button'));
    await settled('/home');
    expect(screen.queryByTestId('apple-signin-message')).toBeNull();
  });

  it('登録済み・契約切れの既存ユーザーは課金画面へ進み、デバイストークンを発行する', async () => {
    const appleUid = 'apple-returning-locked';
    jest.mocked(getCurrentUid).mockReturnValue(null);
    await open();
    await settled('/');

    readActiveGoalId.mockResolvedValue('goal-apple-locked');
    jest.mocked(loadSubscriptionSession).mockResolvedValue(
      session({ uid: appleUid, registered: true, access: 'locked' }),
    );
    mockAppleLoginSuccess(appleUid);

    await fireEvent.press(screen.getByTestId('apple-signin-button'));
    await settled('/paywall');

    expect(ensureDeviceToken).toHaveBeenCalledTimes(1);
    expect(signOutCurrentUser).not.toHaveBeenCalled();
  });

  it('登録済みの目標が見つからないApple アカウントは案内を表示してログアウトし、データを作らない', async () => {
    const appleUid = 'apple-not-registered';
    jest.mocked(getCurrentUid).mockReturnValue(null);
    await open();
    await settled('/');

    readActiveGoalId.mockResolvedValue(null);
    jest.mocked(loadSubscriptionSession).mockResolvedValue(
      session({ uid: appleUid, registered: false, access: 'locked', xLinked: false }),
    );
    mockAppleLoginSuccess(appleUid);

    await fireEvent.press(screen.getByTestId('apple-signin-button'));
    await waitFor(() => expect(screen.getByTestId('apple-signin-message')).toHaveTextContent(
      'この Apple アカウントの登録は見つかりませんでした。『はじめる』から目標を登録してください',
    ));
    expect(signOutCurrentUser).toHaveBeenCalledWith(appleUid);
    expect(ensureDeviceToken).not.toHaveBeenCalled();

    await settled('/');
    expect(screen.getByTestId('onboarding-start-button')).toBeEnabled();
    expect(getCurrentUid()).toBeNull();
  });

  it('Apple サインインのキャンセルは何も表示せずその画面のまま', async () => {
    jest.mocked(getCurrentUid).mockReturnValue(null);
    await open();
    await settled('/');

    jest.mocked(signInWithApple).mockRejectedValue(new AppleSignInCancelledError());

    await fireEvent.press(screen.getByTestId('apple-signin-button'));
    await waitFor(() => expect(signInWithApple).toHaveBeenCalledTimes(1));

    expect(screen.queryByTestId('apple-signin-message')).toBeNull();
    expect(result?.getPathname()).toBe('/');
    expect(screen.getByTestId('onboarding-start-button')).toBeEnabled();
    expect(readActiveGoalId).not.toHaveBeenCalled();
    expect(ensureDeviceToken).not.toHaveBeenCalled();
    expect(signOutCurrentUser).not.toHaveBeenCalled();
  });

  it('Apple サインインの失敗は専用の文言を表示する', async () => {
    jest.mocked(getCurrentUid).mockReturnValue(null);
    await open();
    await settled('/');

    jest.mocked(signInWithApple).mockRejectedValue(new AppleSignInFailedError(new Error('native failure')));

    await fireEvent.press(screen.getByTestId('apple-signin-button'));
    await waitFor(() => expect(screen.getByTestId('apple-signin-message')).toHaveTextContent(
      'ログインできませんでした。時間をおいてもう一度お試しください',
    ));
    expect(readActiveGoalId).not.toHaveBeenCalled();
    expect(signOutCurrentUser).not.toHaveBeenCalled();
  });

  it('Apple サインイン自体が通信不可のときは通信エラーの文言を表示する', async () => {
    jest.mocked(getCurrentUid).mockReturnValue(null);
    await open();
    await settled('/');

    jest.mocked(signInWithApple).mockRejectedValue(new AppleSignInNetworkError(new Error('network down')));

    await fireEvent.press(screen.getByTestId('apple-signin-button'));
    await waitFor(() => expect(screen.getByTestId('apple-signin-message')).toHaveTextContent(
      '通信できませんでした。電波の良い場所で再度お試しください',
    ));
    expect(readActiveGoalId).not.toHaveBeenCalled();
    expect(signOutCurrentUser).not.toHaveBeenCalled();
  });

  it('処理中の二重押しを防ぐ(完了まで signInWithApple を1回しか呼ばない)', async () => {
    jest.mocked(getCurrentUid).mockReturnValue(null);

    // P107の再試行ボタンと同様、実際に渡されたonPressを直接同期的に複数回呼ぶことで
    // 「処理中にもう一度押す」操作を模す(fireEvent.pressは1回の呼び出しごとに
    // ハンドラの完了を待つため、処理中の重複押下を模すことができない)。
    // 初回描画から捕まえられるよう、open() より前に差し替える
    let signInOnPress: (() => void) | undefined;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const AppleAuth = require('expo-apple-authentication') as typeof import('expo-apple-authentication');
    const buttonSpy = jest.spyOn(AppleAuth, 'AppleAuthenticationButton')
      .mockImplementation((props) => {
        if (props.testID === 'apple-signin-button') signInOnPress = props.onPress;
        return <Pressable testID={props.testID} onPress={props.onPress}><Text>Appleでサインイン</Text></Pressable>;
      });
    try {
      await open();
      await settled('/');

      const pending = deferred<{ uid: string }>();
      jest.mocked(signInWithApple).mockReturnValue(pending.promise);

      const press = signInOnPress;
      if (!press) throw new Error('apple-signin-button handler was not captured');
      await act(async () => { press(); press(); press(); });
      expect(signInWithApple).toHaveBeenCalledTimes(1);

      await act(async () => { pending.reject(new AppleSignInCancelledError()); });
      await waitFor(() => expect(screen.queryByTestId('apple-signin-message')).toBeNull());

      // 処理が終わったので、次の押下では再び呼べる
      jest.mocked(signInWithApple).mockRejectedValue(new AppleSignInCancelledError());
      await act(async () => { press(); });
      await waitFor(() => expect(signInWithApple).toHaveBeenCalledTimes(2));
    } finally {
      buttonSpy.mockRestore();
    }
  });

  it('登録状況の確認に失敗したら通信エラーの文言を表示してログアウトする', async () => {
    const appleUid = 'apple-check-failed';
    jest.mocked(getCurrentUid).mockReturnValue(null);
    await open();
    await settled('/');

    readActiveGoalId.mockRejectedValue(new Error('firestore read failed'));
    jest.mocked(loadSubscriptionSession).mockResolvedValue(
      session({ uid: appleUid, registered: false, access: 'locked', xLinked: false }),
    );
    mockAppleLoginSuccess(appleUid);

    await fireEvent.press(screen.getByTestId('apple-signin-button'));
    await waitFor(() => expect(screen.getByTestId('apple-signin-message')).toHaveTextContent(
      '通信できませんでした。電波の良い場所で再度お試しください',
    ));
    expect(signOutCurrentUser).toHaveBeenCalledWith(appleUid);
    expect(ensureDeviceToken).not.toHaveBeenCalled();

    await settled('/');
  });

  it('Apple ログイン導線が表示されても「はじめる」の既存の流れは変わらない', async () => {
    jest.mocked(getCurrentUid).mockReturnValue(null);
    await open();
    await settled('/');

    expect(screen.getByText('アカウントをお持ちの方(機種変更)')).toBeTruthy();
    expect(screen.getByTestId('apple-signin-button')).toBeTruthy();
    expect(screen.getByTestId('onboarding-start-button')).toBeEnabled();

    jest.mocked(loadOnboardingDraft).mockResolvedValue(INITIAL_ONBOARDING_DRAFT);
    await fireEvent.press(screen.getByTestId('onboarding-start-button'));
    await waitFor(() => expect(result?.getPathname()).toBe('/onboarding'));
    expect(signInWithApple).not.toHaveBeenCalled();
  });
});

describe('3-5c-3a ログイン後にpaywallへ移った場合の行き先(problem P-188)', () => {
  it.each([
    { xLinked: true, destination: '/home' },
    { xLinked: false, destination: '/x-link' },
  ])('paywall以外の画面でのログイン後にpaywallへ移ると、利用できれば $destination へ進む', async ({ xLinked, destination }) => {
    await open('/onboarding/pace');
    await settled('/onboarding/pace');

    // pace.tsx での Sign in with Apple 相当(ここでは switchAuthUid で uid の変化だけを模す)。
    // 最初の check() は /onboarding/pace の上で mode='startup' として走り、どの分岐にも当たらない
    const newUid = 'subscription-user-after-login';
    jest.mocked(loadSubscriptionSession).mockResolvedValue(
      session({ uid: newUid, access: 'allowed', xLinked }),
    );
    await act(async () => { switchAuthUid(newUid); });
    await settled('/onboarding/pace');

    // pace.tsx の register() が router.replace('/paywall') するのと同じ遷移。
    // 以後の check() は mode='foreground'(completedUid が確定済み)。
    // P-188 ではAppStateの復帰を経ないとここで止まったままだった
    await act(async () => { router.replace('/paywall'); });
    await settled(destination);
  });

  it('paywall以外の画面でのログイン後にpaywallへ移っても、lockedなら留まる', async () => {
    await open('/onboarding/pace');
    await settled('/onboarding/pace');

    const newUid = 'subscription-user-locked-after-login';
    jest.mocked(loadSubscriptionSession).mockResolvedValue(
      session({ uid: newUid, access: 'locked' }),
    );
    await act(async () => { switchAuthUid(newUid); });
    await settled('/paywall');

    // pace.tsx の register() が router.replace('/paywall') するのと同じ遷移(既に/paywallだが同じ呼び出しを模す)
    await act(async () => { router.replace('/paywall'); });
    await settled('/paywall');
  });
});

describe('3-5c-3b 「登録の処理中」の印(problem P-189)', () => {
  /** pace で印を付けた後に、ログイン済みの人の契約が locked と分かった状態にする */
  async function holdThenLocked() {
    await open('/onboarding/pace');
    await settled('/onboarding/pace');
    await fireEvent.press(screen.getByTestId('hold-registration'));
    jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ access: 'locked' }));
    await appState('background');
    await appState('active');
    await waitFor(() => expect(loadSubscriptionSession).toHaveBeenCalledTimes(2));
    await settled('/onboarding/pace');
  }

  it('印のあるpaceでは登録済みlockedでもpaywallへ移さない', async () => {
    await holdThenLocked();
    expect(screen.getByText('replacement pace')).toBeTruthy();
  });

  it('印のあるpaceから別画面へ移るとpaywallへ戻し、paceへ戻っても印は残らない', async () => {
    await holdThenLocked();
    // paceを残したまま別の画面へ移っても、pace以外では強制する
    await act(async () => { router.push('/timer'); });
    await settled('/paywall');
    // paceへ戻っても、離れた時点で印は外れている
    await act(async () => { router.back(); });
    await settled('/paywall');
  });

  it('印を付けたpaceが外れるとlockedの強制に戻り、新しいpaceでもpaywallへ移す', async () => {
    await holdThenLocked();
    await act(async () => { router.replace('/onboarding'); });
    await settled('/paywall');
    await act(async () => { router.replace('/onboarding/pace'); });
    await settled('/paywall');
  });

  it('pace以外で印を付けても効かない(印はpaceだけのもの)', async () => {
    function Holder() {
      const hold = useRegistrationPaywallHold();
      useEffect(() => hold(), [hold]);
      return <Text>holder</Text>;
    }
    jest.mocked(loadSubscriptionSession).mockResolvedValue(session({ access: 'locked' }));
    await act(async () => {
      result = renderRouter({
        _layout: RootLayout,
        timer: Holder,
        paywall: Paywall,
      }, { initialUrl: '/timer' });
    });
    await settled('/paywall');
  });
});
