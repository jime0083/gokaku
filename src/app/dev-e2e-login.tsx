import type * as RNFBApp from '@react-native-firebase/app';
import type * as RNFBAuth from '@react-native-firebase/auth';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Button, StyleSheet, Text, View } from 'react-native';

import { connectFirebaseEmulatorsIfNeeded } from '../config/firebase';
import { getFirebaseEmulatorConfig } from '../config/firebase-emulator';

/**
 * requirements 9「E2E のログイン」(2026-12-10 決定)専用の開発ビルドだけの画面(タスク 8-6f-1)。
 *
 * Google・Apple のログイン画面は Maestro から操作できないため、Firebase Auth Emulator に
 * あらかじめ用意された試験用ユーザー(scripts/e2e.js が E2E の実行のたびに作る。本番の
 * Firebase には存在しない)でサインインするだけの画面。ユーザーの作成はこの画面では行わない
 * (サインインが失敗したら「scripts/e2e.js がユーザーを作れていない」とみなし、そのまま失敗を表示する。
 * dev-firebase-probe.tsx・dev-lockscreen-spike.tsx のように画面側で作成し直すことはしない)。
 *
 * 本番ビルド・Emulator 未接続では何もしない(他の dev-* 画面と同じ getFirebaseEmulatorConfig の判定。
 * 到達そのものは src/app/_layout.tsx の Stack.Protected guard={__DEV__} で防ぐ。
 * この画面も dev-firebase-probe.tsx と同じ理由で @react-native-firebase/* は関数の中でだけ require する)
 *
 * サインインに成功したらオンボーディングの入口(受験/資格の選択画面)へ進む。
 * 9-0b で初回起動画面(index.tsx)は「はじめる」ボタンが無いローディング画面になり、
 * 未ログインの人だけ自動で次へ進む(登録済み・未登録に関わらずログイン中の人は、SubscriptionBoundary
 * の行き先の決め方のまま変わらないため、この画面からは自動で進めない)。この画面はログイン直後の
 * 開発用ツールのため、index を経由せず直接オンボーディングの入口へ router.replace する。
 * 以降は通常の画面遷移(...→「OK、登録する」)で、すでにログイン中のため registerGoal
 * (src/features/goals/registerGoalFlow.ts の getCurrentUid の判定)がログインを飛ばして登録まで進む
 */

// Auth Emulator 専用のテストユーザー(本番の Firebase には存在しない・接続しない)。
// scripts/e2e-env.js の E2E_TEST_USER_EMAIL/E2E_TEST_USER_PASSWORD と同じ値にすること
// (この値を変えたら両方を直す。EXPO_PUBLIC_・app.json には置かない)
const TEST_EMAIL = 'dev-e2e-login@example.com';
const TEST_PASSWORD = 'dev-e2e-login-password';

type Status =
  | { kind: 'idle' }
  | { kind: 'signing-in' }
  | { kind: 'success'; uid: string }
  | { kind: 'error'; message: string };

export default function DevE2ELoginScreen() {
  const emulatorConfig = getFirebaseEmulatorConfig();
  const router = useRouter();
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  async function signIn() {
    setStatus({ kind: 'signing-in' });
    try {
      connectFirebaseEmulatorsIfNeeded();
      const { getApp } =
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('@react-native-firebase/app') as typeof RNFBApp;
      const { getAuth, signInWithEmailAndPassword } =
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require('@react-native-firebase/auth') as typeof RNFBAuth;
      const credential = await signInWithEmailAndPassword(getAuth(getApp()), TEST_EMAIL, TEST_PASSWORD);
      setStatus({ kind: 'success', uid: credential.user.uid });
      router.replace('/onboarding');
    } catch (error) {
      setStatus({ kind: 'error', message: String(error) });
    }
  }

  useEffect(() => {
    if (!emulatorConfig) {
      return;
    }
    // setState を直接呼ぶ signIn() を effect 本体で同期的に呼ばないよう、setTimeout で1拍ずらす
    // (dev-firebase-probe.tsx と同じやり方)
    const timer = setTimeout(() => {
      void signIn();
    }, 0);
    return () => clearTimeout(timer);
    // 画面を開いたときに1回だけ自動で試みる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!emulatorConfig) {
    return (
      <View style={styles.container}>
        <Text>開発ビルドでのみ使えます</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text testID="dev-e2e-login-status">
        {status.kind === 'idle' && '待機中'}
        {status.kind === 'signing-in' && 'サインイン中...'}
        {status.kind === 'success' && `サインイン成功: uid=${status.uid}`}
        {status.kind === 'error' && `サインイン失敗: ${status.message}`}
      </Text>
      <Button
        testID="dev-e2e-login-retry-button"
        title="もう一度サインインする"
        onPress={() => void signIn()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
    padding: 16,
    backgroundColor: '#FFFFFF',
  },
});
