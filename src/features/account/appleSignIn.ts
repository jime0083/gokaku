/**
 * Sign in with Apple でのログイン処理(3-5b-1。requirements 4-1)。画面には未接続。
 * expo-apple-authentication で Apple の認証を受け、nonce(appleNonce.ts。生の nonce は Firebase に、
 * ハッシュは Apple に渡す)付きで Firebase Auth(React Native Firebase)にログインする。
 *
 * 結果はキャンセル・失敗・通信不可・成功に分けて返す(requirements 4-1)。
 * - キャンセル: AppleSignInCancelledError(画面には何も表示しない。文言を持たない)
 * - 失敗: AppleSignInFailedError(message = requirements 4-1 の文言のまま。画面は error.message を表示する)
 * - 通信不可: AppleSignInNetworkError(message = requirements 4-1 の既存の文言)
 * - 同じメールが Google で登録済み(account-exists-with-different-credential。requirements 4-1
 *   「同じ人が Google と Apple の両方でログインした場合」。信頼できる Apple が上書きするため本番では
 *   まず起きない見込み。念のため。3-11d): AppleSignInAccountExistsError(email・credential を持つ。
 *   詳しい経緯は accountLink.ts 冒頭コメント参照)
 * - 成功: { uid, email } を返す
 *
 * Apple へのログインは EMAIL スコープを要求する(requestedScopes。problem P-206。3-11d の差し戻し)。
 * 要求しないと expo-apple-authentication はメールを開示せず、Firebase の Apple のアカウントに
 * メールが入らないため、同じメールの Google とのまとめが機能しない。FULL_NAME は要求しない
 * (このアプリは表示名を使わないため)。credential.email は初回のログインでしか返らないため、
 * null の場合は identityToken(JWT)の email クレームを読む(appleIdentityTokenEmail.ts。
 * 署名を確かめない判断の理由は同ファイルのコメント参照)
 *
 * users/{uid} の新規作成はこの関数の責務にしない(「OK、登録する」の流れの中で、目標の保存の前に
 * 3-5c-2 側で作る。2026-11-19 コーディネーターの指示)。
 *
 * デバイストークン(requirements 3-2)の発行(ensureDeviceToken)もこの関数では呼ばない
 * (2026-11-19 コーディネーターの指示。理由: (a) 初回起動画面からのログインで未登録と分かった場合は
 * すぐログアウトするため、その前に発行すると users の無いアカウントにトークンだけ作られる・サーバー側で
 * users が無く失敗する (b) 「OK、登録する」では users/{uid} の作成と目標の保存の後に発行するのが自然。
 * 呼ぶ場所は、登録済みと分かった後(3-5b-2)と、登録の保存が終わった後(3-5c-2)にする)
 *
 * @react-native-firebase/* ・expo-apple-authentication は、expo-router が src/app/ 配下の全ファイルを
 * 起動時に読み込む際に未搭載ビルドでクラッシュしないよう、呼び出す関数の中でだけ require する
 * (appleAccountAdapter.ts と同じ理由)
 */
import type * as RNFBAuth from '@react-native-firebase/auth';
import type * as ExpoApple from 'expo-apple-authentication';

import { connectFirebaseEmulatorsIfNeeded } from '@/config/firebase';

import { extractEmailFromAppleIdentityToken } from './appleIdentityTokenEmail';
import { createAppleNonce } from './appleNonce';

/** Apple のサインインがキャンセルされた(requirements 4-1: 何も表示せずその画面のまま) */
export class AppleSignInCancelledError extends Error {
  constructor() {
    super('Appleサインインがキャンセルされました');
    this.name = 'AppleSignInCancelledError';
  }
}

/** Apple または Firebase へのログインに失敗した(requirements 4-1 の文言) */
export class AppleSignInFailedError extends Error {
  readonly cause: unknown;

  constructor(cause?: unknown) {
    super('ログインできませんでした。時間をおいてもう一度お試しください');
    this.name = 'AppleSignInFailedError';
    this.cause = cause;
  }
}

/** 通信できずログインできなかった(requirements 4-1 の既存の文言。他画面の通信エラーと同じ文面) */
export class AppleSignInNetworkError extends Error {
  readonly cause: unknown;

  constructor(cause?: unknown) {
    super('通信できませんでした。電波の良い場所で再度お試しください');
    this.name = 'AppleSignInNetworkError';
    this.cause = cause;
  }
}

/**
 * requirements 4-1「同じ人が Google と Apple の両方でログインした場合」(2026-12-07。problem P-203。
 * problem P-206 で email の取り方を見直し)。Apple で、同じメールアドレスが Google で登録済みだった
 * 場合(auth/account-exists-with-different-credential。信頼できる Apple が上書きするため本番では
 * まず起きない見込み。念のため)。email は expo-apple-authentication の credential.email(EMAIL
 * スコープを求めた初回のログインでのみ返る)。2回目以降で null の場合は identityToken の email
 * クレーム(extractEmailFromAppleIdentityToken)を使う。どちらも得られない場合は null のままとし、
 * 呼び出し側の安全確認(accountLink.ts の verifyAccountLinkSafety)でつながない。
 * credential は signInWithCredential を呼ぶ前に組み立てた Apple の credential をそのまま保持する
 */
export class AppleSignInAccountExistsError extends Error {
  readonly email: string | null;
  readonly credential: RNFBAuth.AuthCredential;

  constructor(email: string | null, credential: RNFBAuth.AuthCredential) {
    super('アカウントの確認が必要です(requirements 4-1 の案内を画面側で表示する)');
    this.name = 'AppleSignInAccountExistsError';
    this.email = email;
    this.credential = credential;
  }
}

export type AppleSignInResult = {
  uid: string;
  email: string | null;
};

/** expo-apple-authentication がキャンセル時に投げる CodedError の code(src/AppleAuthentication.ts で確認) */
function isAppleCancelledError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'ERR_REQUEST_CANCELED';
}

/**
 * RNFB の Auth エラーは `${namespace}/${code}` 形式になる(appleAccountAdapter.ts の
 * isPermissionDeniedError と同じ理由。namespace は通常 'auth')。iOS ネイティブ SDK は
 * ネットワーク到達不可を 'network-request-failed' にマップする(RNFBAuthHelper.m で確認)
 */
function isFirebaseNetworkError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.endsWith('network-request-failed');
}

/**
 * auth/account-exists-with-different-credential か(requirements 4-1「同じ人が Google と Apple の
 * 両方でログインした場合」。namespace は通常 'auth'。isFirebaseNetworkError と同じ理由で suffix 一致)
 */
function isAccountExistsError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.endsWith('account-exists-with-different-credential');
}

/**
 * Sign in with Apple で Firebase Auth にログインする。
 * デバイストークンの発行はここでは行わない(呼び出し側(3-5b-2・3-5c-2)の責務。上の説明を参照)。
 */
export async function signInWithApple(): Promise<AppleSignInResult> {
  connectFirebaseEmulatorsIfNeeded();

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Apple = require('expo-apple-authentication') as typeof ExpoApple;
  const { rawNonce, hashedNonce } = await createAppleNonce();

  let credential: ExpoApple.AppleAuthenticationCredential;
  try {
    credential = await Apple.signInAsync({
      nonce: hashedNonce,
      requestedScopes: [Apple.AppleAuthenticationScope.EMAIL],
    });
  } catch (error) {
    if (isAppleCancelledError(error)) {
      throw new AppleSignInCancelledError();
    }
    throw new AppleSignInFailedError(error);
  }

  if (typeof credential.identityToken !== 'string' || credential.identityToken.trim().length === 0) {
    throw new AppleSignInFailedError();
  }

  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const authSdk = require('@react-native-firebase/auth') as typeof RNFBAuth;
  const auth = authSdk.getAuth();
  const firebaseCredential = authSdk.AppleAuthProvider.credential(credential.identityToken, rawNonce);

  try {
    const result = await authSdk.signInWithCredential(auth, firebaseCredential);
    return { uid: result.user.uid, email: result.user.email ?? null };
  } catch (error) {
    if (isAccountExistsError(error)) {
      const email = credential.email ?? extractEmailFromAppleIdentityToken(credential.identityToken);
      throw new AppleSignInAccountExistsError(email, firebaseCredential);
    }
    if (isFirebaseNetworkError(error)) {
      throw new AppleSignInNetworkError(error);
    }
    throw new AppleSignInFailedError(error);
  }
}
