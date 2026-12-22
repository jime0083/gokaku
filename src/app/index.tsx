import LottieView from 'lottie-react-native';
import { useRouter } from 'expo-router';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import { getCurrentUid } from '@/config/firebase';
import { useAccountActions } from '@/features/account/AccountActionBoundary';
import { useSubscriptionAccess } from '@/features/billing/SubscriptionBoundary';
import { loadRelinkIntent } from '@/features/xLink/relinkIntentStorage';
import { loadGoalReplacement } from '@/features/onboarding/replacementStorage';
import { loadOnboardingDraft } from '@/features/onboarding/storage';
import { resolveOnboardingResumeRoute } from '@/features/onboarding/navigation';
import { colors } from '@/theme/colors';

const loadingAnimation = require('../../assets/lottie/loading-dots-blue.json');
const appIcon = require('../../assets/app-icon-v3.png');

/**
 * 初めての人(未ログイン)が次の画面へ自動で進むまでの最低表示時間(ミリ秒。
 * requirements 11「オンボーディングの修正」1。9-0b。2026-12-17 ユーザー決定(案A))
 */
const MIN_DISPLAY_MS = 1000;

/**
 * 起動時のローディング画面(requirements 4-1・11「オンボーディングの修正」1。9-0b。案A)。
 * アプリのアイコン・「合格タイマー」・「勉強をサボれなくするアプリ」・Loading Dots のアニメーションだけを表示する
 * (「はじめる」ボタンは出さない)。
 *
 * 初めての人(未ログイン。getCurrentUid() === null)と、ログイン中だが登録が終わっていない人
 * (users/{uid} はあるが目標の保存の途中でアプリが落ちた等。registrationStatus が
 * 'unregistered'。2026-12-22 補足。problem P-226)は、端末の確認(下のコメントの resume。
 * goalReplacement・relinkIntent の読み込み)と登録状況の確認(SubscriptionBoundary の
 * registrationStatus)が終わり、かつ最低 MIN_DISPLAY_MS 経過したら、端末に一時保存された
 * 入力から再開先を求めて自動で進む(2026-12-17 ユーザー決定(案A)。旧い「はじめる」と同じ行き先)。
 *
 * 登録済みの人(registrationStatus が 'registered')は、この画面からは何も自動で進めない。
 * 行き先は今までどおり SubscriptionBoundary が決め、そのタイミングも変えない(案A)。その間は
 * このローディング画面が(SubscriptionBoundary 自身のブロック表示の下に)見えていればよい。
 * 登録状況がまだ分からない('unknown')間は、登録済みの人を誤ってオンボーディングへ送らない
 * ため、ログイン中の人はどちらの判定でも進めない
 *
 * この画面がこの画面自身でログインを行わなくても、既にログイン中のまま再起動した場合
 * (例: 「OK、登録する」の目標入れ替えの確認やX連携の再連携の案内が出た途中でアプリを
 * 終了した場合)に備え、目標入れ替え・再連携の再開先を調べて SubscriptionBoundary に
 * 報告する処理は引き続き行う(ログイン済みで起動したときの判定。この画面でログインは
 * しない)
 */
export default function LaunchScreen() {
  const router = useRouter();
  const accountActions = useAccountActions();
  const { ready, isReady } = accountActions;
  const { reportLaunchInspection, registrationStatus } = useSubscriptionAccess();
  const uid = getCurrentUid();
  // 自動で進められるか(未ログイン、またはログイン中だが未登録)。登録済みかまだ分からない間は
  // 'blocked' にし、登録済みの人を誤ってオンボーディングへ送らない(2026-12-22。problem P-226)
  const autoAdvance: 'advance' | 'blocked' =
    uid === null || registrationStatus(uid) === 'unregistered' ? 'advance' : 'blocked';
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

  // 最低表示時間(自動で進む人(未ログイン・未登録)だけが使う。requirements 11「オンボーディングの
  // 修正」1。案A・problem P-226)
  const [minDisplayElapsed, setMinDisplayElapsed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setMinDisplayElapsed(true), MIN_DISPLAY_MS);
    return () => clearTimeout(timer);
  }, []);

  // 未ログイン、またはログイン中だが未登録の人だけ、端末の確認・登録状況の確認が終わり
  // 最低表示時間も過ぎたら自動で進む(案A・problem P-226)。登録済みの人(registrationStatus
  // が 'registered')と、まだ登録状況が分からない人はここでは何もしない(登録済みの人の
  // 行き先・タイミングは今までどおり SubscriptionBoundary が決める)
  const advanced = useRef(false);
  useEffect(() => {
    if (autoAdvance !== 'advance' || checkingReplacement || !minDisplayElapsed || advanced.current) return;
    advanced.current = true;
    let cancelled = false;
    void (async () => {
      const draft = await loadOnboardingDraft();
      if (cancelled || !isReady() || getCurrentUid() !== uid) {
        advanced.current = false;
        return;
      }
      const route = resolveOnboardingResumeRoute(draft, Date.now());
      router.push(route);
    })();
    return () => { cancelled = true; };
  }, [autoAdvance, checkingReplacement, isReady, minDisplayElapsed, router, uid]);

  return (
    <View style={styles.container} testID="launch-screen">
      <Image
        testID="launch-app-icon"
        source={appIcon}
        style={styles.icon}
      />
      <Text style={styles.title}>合格タイマー</Text>
      <Text style={styles.subtitle}>勉強時間をフォロワーがチェックし、勉強をサボれなくするアプリ</Text>
      <LottieView
        testID="launch-loading-animation"
        source={loadingAnimation}
        autoPlay
        loop
        style={styles.lottie}
      />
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
  icon: {
    width: 72,
    height: 72,
    borderRadius: 16,
  },
  title: {
    marginTop: 16,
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
  lottie: {
    marginTop: 24,
    width: 90,
    height: 90,
  },
});
