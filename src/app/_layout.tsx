import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { assertProductionFirebaseConfigured } from '@/config/firebase';
import { AccountActionBoundary } from '@/features/account/AccountActionBoundary';
import { SubscriptionBoundary } from '@/features/billing/SubscriptionBoundary';
import { useDeviceTokenSync } from '@/features/deviceToken/useDeviceTokenSync';

export default function RootLayout() {
  // Release ビルドが Emulator 用の設定のまま配布されていないかを、最初の描画で確認する(try/catch で
  // 握りつぶされない場所。problem P-185。3-5b-4)。フックではなく描画の中で直接呼ぶことで、
  // 例外が React の描画をそのまま止める(useEffect・ensureDeviceToken のような
  // 「失敗を握ってよい既存処理」を経由しない)
  assertProductionFirebaseConfigured();

  // ログイン中のユーザー向けに、デバイストークンの発行・作り直しを起動時・他のアプリから戻ったときに試みる
  // (5-3a-2。requirements 3-2)
  useDeviceTokenSync();

  return (
    <AccountActionBoundary>
      <SubscriptionBoundary>
        <Stack screenOptions={{ headerShown: false }}>
          <Stack.Protected guard={__DEV__}>
            <Stack.Screen name="dev-account-spike" />
            <Stack.Screen name="dev-firebase-probe" />
            <Stack.Screen name="dev-iap-probe" />
            <Stack.Screen name="dev-license-probe" />
            <Stack.Screen name="dev-maestro-text-probe" />
            <Stack.Screen name="dev-design-tokens" />
            <Stack.Screen name="dev-lockscreen-spike" />
            <Stack.Screen name="dev-e2e-login" />
            <Stack.Screen name="dev-achievement-notice-probe" />
            <Stack.Screen name="dev-weekly-summary-probe" />
          </Stack.Protected>
        </Stack>
      </SubscriptionBoundary>
      <StatusBar style="dark" />
    </AccountActionBoundary>
  );
}
