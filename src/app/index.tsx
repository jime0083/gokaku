import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRouter } from 'expo-router';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type * as ExpoApple from 'expo-apple-authentication';
import { getCurrentUid, signOutCurrentUser } from '@/config/firebase';
import { useAccountActions } from '@/features/account/AccountActionBoundary';
import { useSubscriptionAccess } from '@/features/billing/SubscriptionBoundary';
import { loadRelinkIntent } from '@/features/xLink/relinkIntentStorage';
import { loadGoalReplacement } from '@/features/onboarding/replacementStorage';
import { StyleSheet, Text, View } from 'react-native';

import { ErrorText } from '@/components/ErrorText';
import { PrimaryButton } from '@/components/PrimaryButton';
import {
  AppleSignInCancelledError,
  signInWithApple,
} from '@/features/account/appleSignIn';
import { checkAccountRegistration } from '@/features/account/accountRegistrationCheck';
import { createAccountRegistrationCheckDeps } from '@/features/account/accountRegistrationCheckDeps';
import { purgeForeignLocalAccountData } from '@/features/account/localAccountData';
import { purgeForeignNativeAccountData } from '@/features/account/nativeAccountPurge';
import { ensureDeviceToken } from '@/features/deviceToken/ensureDeviceToken';
import { loadOnboardingDraft } from '@/features/onboarding/storage';
import { resolveOnboardingResumeRoute } from '@/features/onboarding/navigation';
import { colors } from '@/theme/colors';
import { radius } from '@/theme/radius';
import { spacing } from '@/theme/spacing';
import { typography } from '@/theme/typography';

/** requirements 4-1(2026-11-18 決定)の文言そのまま */
const NOT_REGISTERED_MESSAGE =
  'この Apple アカウントの登録は見つかりませんでした。『はじめる』から目標を登録してください';
/** requirements 4-1 の既存の通信エラー文言(他画面と同じ文面) */
const COMMUNICATION_ERROR_MESSAGE = '通信できませんでした。電波の良い場所で再度お試しください';

/**
 * 初回起動画面(requirements 4-1)。「はじめる」ボタンと、機種変更などの既存ユーザー向けの
 * Apple 公式「Appleでサインイン」ボタン(3-5b-2)を表示する。
 * 端末に一時保存された入力があれば、続きの画面から再開する(requirements 4-1)。
 *
 * ログイン後の行き先(課金状態に応じたホーム/課金画面)は、この画面では判定しない。
 * Sign in with Apple(appleSignIn.ts)が Firebase Auth の現在のユーザーを切り替えると、
 * 既存の SubscriptionBoundary(RootLayout 配下)が自動でそれを検知し、登録済みユーザーを
 * 課金状態に応じて適切な画面へ進める(requirements 4-1: 「新しい行き先の判定を自前で作らない」)
 */
export default function LaunchScreen() {
  const router = useRouter();
  const accountActions = useAccountActions();
  const { ready, isReady } = accountActions;
  const { reportLaunchInspection } = useSubscriptionAccess();
  const uid = getCurrentUid();
  const identity = useRef({ accountActions, uid });
  useLayoutEffect(() => {
    identity.current = { accountActions, uid };
  });
  const [checkedAccountActions, setCheckedAccountActions] = useState<{
    owner: typeof accountActions;
    uid: string | null;
  } | null>(null);
  const checkingReplacement = !ready ||
    checkedAccountActions?.owner !== accountActions || checkedAccountActions?.uid !== uid;
  useEffect(() => {
    if (!ready) return;
    let mounted = true;
    let generation = 0;
    let working = false;
    let completed = false;
    const valid = () => mounted && isReady() && getCurrentUid() === uid &&
      identity.current.accountActions === accountActions && identity.current.uid === uid;
    const resume = async () => {
      if (!valid() || working || completed) return;
      working = true;
      const token = ++generation;
      reportLaunchInspection(uid, accountActions, { phase: 'checking', retry });
      try {
        const record = uid ? await loadGoalReplacement(uid) : null;
        if (!valid() || generation !== token) return;
        const relinkIntent = !record && uid ? await loadRelinkIntent(uid) : false;
        if (!valid() || generation !== token) return;
        const route = record
          ? record.committedGoalId ? '/onboarding/pace' : resolveOnboardingResumeRoute(record.draft, Date.now())
          : relinkIntent ? '/x-link?mode=relink' : undefined;
        completed = true;
        reportLaunchInspection(uid, accountActions, Boolean(record || relinkIntent), route);
        setCheckedAccountActions({ owner: accountActions, uid });
      } catch {
        if (valid() && generation === token) {
          reportLaunchInspection(uid, accountActions, { phase: 'error', retry });
        }
      } finally {
        if (generation === token) working = false;
      }
    };
    function retry() { void resume(); }
    retry();
    return () => { mounted = false; ++generation; };
  }, [accountActions, isReady, ready, reportLaunchInspection, uid]);

  const handleStart = async () => {
    if (!isReady() || checkingReplacement || getCurrentUid() !== uid) return;
    const draft = await loadOnboardingDraft();
    if (!isReady() || getCurrentUid() !== uid) return;
    const route = resolveOnboardingResumeRoute(draft, Date.now());
    router.push(route);
  };

  const [appleMessage, setAppleMessage] = useState<string | null>(null);
  // 二重押し防止(requirements 4-1)は ref で持つ(useState だと、連続した同期呼び出しでは
  // 古いレンダーのクロージャが古い値を参照してしまい防げないことがある。
  // ensureDeviceToken.ts の issuing・accountActionFlow.ts の busy と同じ理由・同じ作り)
  const appleProcessing = useRef(false);

  const handleAppleSignIn = async () => {
    if (!isReady() || checkingReplacement || appleProcessing.current) return;
    appleProcessing.current = true;
    setAppleMessage(null);

    let signedInUid: string;
    try {
      const result = await signInWithApple();
      signedInUid = result.uid;
    } catch (error) {
      if (!(error instanceof AppleSignInCancelledError)) {
        // AppleSignInFailedError・AppleSignInNetworkError は message が requirements の文言そのもの
        setAppleMessage(error instanceof Error ? error.message : COMMUNICATION_ERROR_MESSAGE);
      }
      appleProcessing.current = false;
      return;
    }

    try {
      const status = await checkAccountRegistration(createAccountRegistrationCheckDeps(), signedInUid);
      if (status === 'registered') {
        // ログイン中のアカウント以外の端末の記録(他アカウント・legacy)を使う前に消す
        // (requirements 3-2「端末内の記録の持ち主」2026-11-29 決定。problem P-179・P-194)
        await purgeForeignLocalAccountData(
          signedInUid,
          AsyncStorage,
          async () => {
            if (getCurrentUid() !== signedInUid) throw new Error('uid-changed');
          },
        );
        // ネイティブ側(App Group・Keychain・通知・ライブアクティビティ)も同じ地点で消す
        // (problem P-196。3-7e)。失敗時は下の catch で JS の消去の失敗と同じ扱いにする
        await purgeForeignNativeAccountData(signedInUid);
        await ensureDeviceToken();
        // 以降の遷移(ホーム/課金画面)は SubscriptionBoundary が uid の変化を検知して行う
      } else {
        await signOutCurrentUser(signedInUid);
        setAppleMessage(NOT_REGISTERED_MESSAGE);
      }
    } catch {
      // 登録状況の確認(checkAccountRegistration)に失敗した場合
      await signOutCurrentUser(signedInUid);
      setAppleMessage(COMMUNICATION_ERROR_MESSAGE);
    } finally {
      appleProcessing.current = false;
    }
  };

  // expo-apple-authentication は未搭載ビルドでの起動時クラッシュを避けるため、呼び出す関数・
  // レンダリングの中でだけ require する(appleSignIn.ts と同じ理由)
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const AppleAuthentication = require('expo-apple-authentication') as typeof ExpoApple;

  return (
    <View style={styles.container}>
      <Text style={styles.title}>合格ウォッチ</Text>
      <Text style={styles.subtitle}>勉強時間をフォロワーがチェックし、勉強をサボれなくするアプリ</Text>
      <View style={styles.buttonArea}>
        <PrimaryButton title="はじめる" disabled={!ready || checkingReplacement} onPress={handleStart} testID="onboarding-start-button" />
      </View>
      <View style={styles.loginArea}>
        <Text style={styles.loginLabel}>アカウントをお持ちの方(機種変更)</Text>
        <AppleAuthentication.AppleAuthenticationButton
          testID="apple-signin-button"
          buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_IN}
          buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
          cornerRadius={radius.sm}
          style={styles.appleButton}
          onPress={handleAppleSignIn}
        />
        <ErrorText testID="apple-signin-message" message={appleMessage} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
    paddingHorizontal: 24,
  },
  title: {
    fontSize: 24,
    fontWeight: 'bold',
    color: colors.primary,
  },
  subtitle: {
    marginTop: 12,
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  buttonArea: {
    marginTop: 32,
    width: '100%',
  },
  loginArea: {
    marginTop: spacing.lg,
    width: '100%',
    alignItems: 'center',
  },
  loginLabel: {
    fontSize: typography.caption.fontSize,
    color: colors.textSecondary,
    marginBottom: spacing.sm,
  },
  appleButton: {
    width: '100%',
    height: 44,
  },
});
