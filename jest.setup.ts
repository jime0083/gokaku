// Jest 全体のセットアップ。
// AsyncStorage はネイティブモジュールのため、公式のモック実装に差し替える
// (参考: https://react-native-async-storage.github.io/async-storage/docs/advanced/jest)
jest.mock('@react-native-async-storage/async-storage', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

// @react-native-picker/picker・@react-native-community/datetimepicker はネイティブのホストコンポーネントを
// 提供するため、Jest(react-test-renderer)環境ではそのままレンダリングできない。
// onValueChange / onChange をテストから直接呼べる最小構成のモックに差し替える
// (参考: 画面テストでは fireEvent(getByTestId(id), 'valueChange', value) のように呼ぶ)
jest.mock('@react-native-picker/picker', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View } = require('react-native');

  const Picker = ({ testID, selectedValue, onValueChange, children }: never) =>
    React.createElement(View, { testID, selectedValue, onValueChange }, children);
  function PickerItem() {
    return null;
  }
  Picker.Item = PickerItem;

  return { Picker };
});

// react-native-safe-area-context はネイティブの insets 計測が必要なため、公式のモック実装に差し替える
// (参考: https://github.com/th3rdwave/react-native-safe-area-context#jest)
jest.mock('react-native-safe-area-context', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('react-native-safe-area-context/jest/mock').default,
);

jest.mock('@react-native-community/datetimepicker', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View } = require('react-native');

  return {
    __esModule: true,
    default: ({ testID, value, onChange }: never) =>
      React.createElement(View, { testID, value, onChange }),
  };
});

// @react-native-firebase/* はネイティブモジュール(NativeRNFBTurboApp 等)を直接 require するため、
// Jest(ネイティブモジュール未登録)環境では import しただけで例外になる(3-5a で確認)。
// このアプリでは Emulator 接続・サインイン・Firestore 読み書きは検証用画面でのみ使うため、
// 呼び出されないことを前提にした最小のモックに差し替える
jest.mock('@react-native-firebase/app', () => ({
  getApp: jest.fn(() => ({})),
}));
jest.mock('@react-native-firebase/auth', () => ({
  getAuth: jest.fn(() => ({ currentUser: null })),
  connectAuthEmulator: jest.fn(),
  createUserWithEmailAndPassword: jest.fn(),
  signInWithEmailAndPassword: jest.fn(),
  signOut: jest.fn(),
}));
jest.mock('@react-native-firebase/firestore', () => ({
  getFirestore: jest.fn(() => ({})),
  connectFirestoreEmulator: jest.fn(),
  doc: jest.fn(),
  getDoc: jest.fn(),
  setDoc: jest.fn(),
}));
jest.mock('@react-native-firebase/functions', () => ({
  getFunctions: jest.fn(() => ({})),
  connectFunctionsEmulator: jest.fn(),
  httpsCallable: jest.fn(),
}));

// expo-notifications はネイティブの通知センターを使うため、Jest 環境では明示的にモックする(5-2c)。
// 既定値は「許可あり・予約なし」にし、通知の許可・通知レイヤーに関わらないテスト(既存のタイマー画面テスト等)に
// 影響しないようにする。個別のテストは `import * as Notifications from 'expo-notifications'` した上で
// 各 jest.fn() の戻り値を上書きする
jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  setNotificationCategoryAsync: jest.fn().mockResolvedValue(undefined),
  requestPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted', granted: true }),
  getPermissionsAsync: jest.fn().mockResolvedValue({ status: 'granted', granted: true }),
  scheduleNotificationAsync: jest.fn().mockResolvedValue('mock-notification-id'),
  cancelScheduledNotificationAsync: jest.fn().mockResolvedValue(undefined),
  getAllScheduledNotificationsAsync: jest.fn().mockResolvedValue([]),
  addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  getLastNotificationResponse: jest.fn(() => null),
  clearLastNotificationResponse: jest.fn(),
  SchedulableTriggerInputTypes: { DATE: 'date', TIME_INTERVAL: 'timeInterval' },
}));

// Subscription management uses native StoreKit UI; unit/router tests never open it.
jest.mock('expo-iap', () => ({ showManageSubscriptionsIOS: jest.fn().mockResolvedValue([]) }));

// lottie-react-native はコード生成されたネイティブのホストコンポーネント(NativeLottieAnimationView)を
// 描画するため、Jest(react-test-renderer)環境ではそのままレンダリングできない(9-0c)。
// testID・source・autoPlay・loop・style だけをそのまま伝える View に差し替える
jest.mock('lottie-react-native', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View } = require('react-native');

  const LottieView = ({ testID, source, autoPlay, loop, style }: never) =>
    React.createElement(View, { testID, source, autoPlay, loop, style });

  return { __esModule: true, default: LottieView };
});

// expo-apple-authentication はネイティブの認証 UI・公式ボタン(ASAuthorizationAppleIDButton)を
// 提供するため、Jest 環境ではそのままレンダリング・呼び出しできない。ペース確認の「ログインして
// 登録する」の重ねた表示(pace.tsx。3-11c)が常にこのモジュールを使うため、全テストで共通の
// 最小モックに差し替える(ボタンは testID・onPress をそのまま伝える Pressable にする)。
// signInAsync 等の挙動を確かめるテスト(appleSignIn.test.ts 等)は個別にさらに上書きする
jest.mock('expo-apple-authentication', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Pressable, Text } = require('react-native');

  const AppleAuthenticationButton = ({ testID, onPress, style }: never) =>
    React.createElement(
      Pressable,
      { testID, onPress, style, accessibilityRole: 'button' },
      React.createElement(Text, null, 'Appleでサインイン'),
    );

  return {
    AppleAuthenticationButton,
    AppleAuthenticationButtonType: { SIGN_IN: 0, CONTINUE: 1, SIGN_UP: 2 },
    AppleAuthenticationButtonStyle: { WHITE: 0, WHITE_OUTLINE: 1, BLACK: 2 },
    // appleSignIn.ts が requestedScopes: [AppleAuthenticationScope.EMAIL] を渡す(problem P-206)
    AppleAuthenticationScope: { FULL_NAME: 0, EMAIL: 1 },
    signInAsync: jest.fn(),
    isAvailableAsync: jest.fn().mockResolvedValue(true),
  };
});

// @react-native-google-signin/google-signin はネイティブの認証 UI・公式ボタン(GIDSignInButton)を
// 提供するため、Jest 環境ではそのままレンダリング・呼び出しできない。ペース確認の「ログインして
// 登録する」の重ねた表示(pace.tsx。3-11c)が常にこのモジュールを使うため、expo-apple-authentication と
// 同じ形で全テストで共通の最小モックに差し替える(ボタンは testID・onPress をそのまま伝える
// Pressable にする)。signIn 等の挙動を確かめるテスト(googleSignIn.test.ts 等)は個別にさらに上書きする
// expo-store-review はネイティブの StoreKit(SKStoreReviewController)の API を直接呼ぶため、
// Jest 環境ではそのまま import・呼び出しできない(9-2 の前の制約確認)。
// requestReview を呼んだこと自体を確かめたいテストのための最小モック。
// 既定値は「使える」にし、個別のテストは必要に応じて各 jest.fn() の戻り値を上書きする
jest.mock('expo-store-review', () => ({
  isAvailableAsync: jest.fn().mockResolvedValue(true),
  hasAction: jest.fn().mockResolvedValue(true),
  requestReview: jest.fn().mockResolvedValue(undefined),
  storeUrl: jest.fn(() => null),
}));

jest.mock('@react-native-google-signin/google-signin', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const React = require('react');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { Pressable, Text } = require('react-native');

  const GoogleSigninButton = ({ testID, onPress, style }: never) =>
    React.createElement(
      Pressable,
      { testID, onPress, style, accessibilityRole: 'button' },
      React.createElement(Text, null, 'Googleでログイン'),
    );
  GoogleSigninButton.Size = { Icon: 0, Standard: 1, Wide: 2 };
  GoogleSigninButton.Color = { Dark: 'dark', Light: 'light' };

  return {
    GoogleSignin: { configure: jest.fn(), signIn: jest.fn() },
    isCancelledResponse: jest.fn(() => false),
    GoogleSigninButton,
  };
});
