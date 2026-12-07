/**
 * Google でのログイン処理(3-11b。requirements 4-1。problem P-203)。画面には未接続。
 * @react-native-google-signin/google-signin で Google の認証を受け、取得した ID トークンで
 * Firebase Auth(React Native Firebase)にログインする。appleSignIn.ts と同じ形(キャンセル・失敗・
 * 通信不可を分けて返す)にする。
 *
 * - キャンセル: GoogleSignInCancelledError(画面には何も表示しない。文言を持たない)
 * - 失敗: GoogleSignInFailedError(message = requirements 4-1 の文言のまま)
 * - 通信不可: GoogleSignInNetworkError(message = requirements 4-1 の既存の文言)
 * - 成功: { uid } を返す
 *
 * users/{uid} の作成・デバイストークンの発行はこの関数の責務にしない(appleSignIn.ts と同じ理由。
 * 呼び出し側(3-11c 以降)で行う)。
 *
 * GoogleSignin.configure() は iosClientId を渡さない場合、アプリにバンドルされた
 * GoogleService-Info.plist の CLIENT_ID を自動で読む(node_modules の ios 実装で確認)。
 * 開発ビルドは config/GoogleService-Info.emulator.plist(本番の CLIENT_ID・REVERSED_CLIENT_ID を
 * 書き込み済み)、本番ビルドはリポジトリ直下の本番の plist が使われる(3-5b-3 の仕組みのまま)。
 *
 * @react-native-google-signin/google-signin・@react-native-firebase/* は、expo-router が
 * src/app/ 配下の全ファイルを起動時に読み込む際に未搭載ビルドでクラッシュしないよう、
 * 呼び出す関数の中でだけ require する(appleSignIn.ts と同じ理由)
 */
import type * as RNFBAuth from '@react-native-firebase/auth';
import type * as RNGoogleSignin from '@react-native-google-signin/google-signin';

import { connectFirebaseEmulatorsIfNeeded } from '@/config/firebase';

/** Google のサインインがキャンセルされた(requirements 4-1: 何も表示せずその画面のまま) */
export class GoogleSignInCancelledError extends Error {
  constructor() {
    super('Googleサインインがキャンセルされました');
    this.name = 'GoogleSignInCancelledError';
  }
}

/** Google または Firebase へのログインに失敗した(requirements 4-1 の文言) */
export class GoogleSignInFailedError extends Error {
  readonly cause: unknown;

  constructor(cause?: unknown) {
    super('ログインできませんでした。時間をおいてもう一度お試しください');
    this.name = 'GoogleSignInFailedError';
    this.cause = cause;
  }
}

/** 通信できずログインできなかった(requirements 4-1 の既存の文言。他画面の通信エラーと同じ文面) */
export class GoogleSignInNetworkError extends Error {
  readonly cause: unknown;

  constructor(cause?: unknown) {
    super('通信できませんでした。電波の良い場所で再度お試しください');
    this.name = 'GoogleSignInNetworkError';
    this.cause = cause;
  }
}

export type GoogleSignInResult = {
  uid: string;
};

/**
 * RNFB の Auth エラーは `${namespace}/${code}` 形式になる(appleSignIn.ts の
 * isFirebaseNetworkError と同じ理由。namespace は通常 'auth')。iOS ネイティブ SDK は
 * ネットワーク到達不可を 'network-request-failed' にマップする(RNFBAuthHelper.m で確認)
 */
function isFirebaseNetworkError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.endsWith('network-request-failed');
}

/**
 * Google でログインして Firebase Auth にログインする。
 * users/{uid} の作成・デバイストークンの発行はここでは行わない(呼び出し側の責務)。
 */
export async function signInWithGoogle(): Promise<GoogleSignInResult> {
  connectFirebaseEmulatorsIfNeeded();

  const googleSigninSdk =
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('@react-native-google-signin/google-signin') as typeof RNGoogleSignin;
  const { GoogleSignin, isCancelledResponse } = googleSigninSdk;

  let response: RNGoogleSignin.SignInResponse;
  try {
    GoogleSignin.configure();
    response = await GoogleSignin.signIn();
  } catch (error) {
    throw new GoogleSignInFailedError(error);
  }

  if (isCancelledResponse(response)) {
    throw new GoogleSignInCancelledError();
  }

  const idToken = response.data.idToken;
  if (typeof idToken !== 'string' || idToken.trim().length === 0) {
    throw new GoogleSignInFailedError();
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const authSdk = require('@react-native-firebase/auth') as typeof RNFBAuth;
  const auth = authSdk.getAuth();
  const firebaseCredential = authSdk.GoogleAuthProvider.credential(idToken);

  try {
    const result = await authSdk.signInWithCredential(auth, firebaseCredential);
    return { uid: result.user.uid };
  } catch (error) {
    if (isFirebaseNetworkError(error)) {
      throw new GoogleSignInNetworkError(error);
    }
    throw new GoogleSignInFailedError(error);
  }
}
