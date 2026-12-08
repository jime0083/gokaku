/**
 * requirements 4-1「同じ人が Google と Apple の両方でログインした場合」(2026-12-07。problem P-203)。
 * 「OK、登録する」のログインが account-exists-with-different-credential になったときの、
 * 本人確認の安全確認と、最初のログインの credential をつなぐ処理(3-11d)。
 * 呼び出し元は src/features/goals/registerGoalFlow.ts(confirmAccountLinkAndRegister)。
 * 表示(案内の重ね表示・ボタン)は src/app/onboarding/pace.tsx が担う。
 *
 * credential の持ち方(このタスクの完了条件2「最初のログインの credential を、エラーから取り出して
 * 持っておく方法を確かめる」の調査結果):
 * - @react-native-firebase/auth 26.4.0 の GoogleAuthProvider.credentialFromError /
 *   OAuthProvider.credentialFromError は「Always returns null on React Native Firebase.
 *   Credentials are not extractable from native provider errors.」と明記している
 *   (node_modules/@react-native-firebase/auth/lib/providers/GoogleAuthProvider.ts 等)。
 * - iOS 側(ios/RNFBAuth/RNFBAuthHelper.m の getJSError)は FIRAuthErrorUserInfoEmailKey
 *   (firebase-ios-sdk の FIRAuthErrors.h で「already exists」系のエラーに載る、既存アカウントの
 *   メールアドレス)を読んでおらず、エラーの userInfo.authCredential に積むのも
 *   FIRAuthErrorUserInfoUpdatedCredentialKey(今回のログイン試行の credential を復元する用)だけで、
 *   メールアドレスはどちらの経路でも JS 側に渡らない
 * - そのため「エラーから取り出す」のではなく、signInWithGoogle・signInWithApple が
 *   signInWithCredential を呼ぶ「前」に自分で組み立てた credential と、ログインしようとした
 *   メールアドレス(Google は GoogleSignin.signIn() の応答(response.data.user.email。常に
 *   文字列で返る。@react-native-google-signin/google-signin の types.d.ts の User 型で確認)、
 *   Apple は expo-apple-authentication の credential.email。EMAIL スコープを要求していない・
 *   2回目以降のログインでは Apple 自体が null を返す仕様のため、本番ではほぼ常に null)を
 *   そのまま保持しておく(GoogleSignInAccountExistsError・AppleSignInAccountExistsError)。
 *   この credential は idToken 等から毎回同じ内容を組み立てられる(OAuthCredential のコンストラクタ
 *   (lib/credentials/OAuthCredential.ts)がキャッシュに依存せず token/secret を直接積むため)ため、
 *   ネイティブ側の一時キャッシュ(エラー時だけ作られる authCredential のハッシュ)に依存しない、
 *   より確実な方法になっている
 *
 * @react-native-firebase/auth は、expo-router が src/app/ 配下の全ファイルを起動時に読み込む際に
 * 未搭載ビルドでクラッシュしないよう、呼び出す関数の中でだけ require する(appleSignIn.ts と同じ理由)
 */
import type * as RNFBAuth from '@react-native-firebase/auth';

import { connectFirebaseEmulatorsIfNeeded } from '@/config/firebase';

/** requirements 4-1「ログインの方法」(2026-12-07。problem P-203)で選べる2つの方法 */
export type SignInMethod = 'google' | 'apple';

/** requirements 4-1「同じ人が Google と Apple の両方でログインした場合」の、つなぐ前の確認待ちの状態 */
export type PendingAccountLink = {
  /** 失敗したほう(今回選んだ方法) */
  readonly attemptedMethod: SignInMethod;
  /** 本人確認に使うほう(すでに登録されている方法) */
  readonly confirmMethod: SignInMethod;
  /** attemptedMethod でログインしようとしたメールアドレス(取得できない場合は null。上のコメント参照) */
  readonly email: string | null;
  /** 本人確認が通ったらつなぐ、attemptedMethod の credential */
  readonly credential: RNFBAuth.AuthCredential;
};

/**
 * つなぐのに失敗した・本人確認のログインが別人だった場合(requirements 4-1 の文言そのまま。
 * GoogleSignInFailedError・AppleSignInFailedError と同じ文言)
 */
export class AccountLinkFailedError extends Error {
  readonly cause: unknown;

  constructor(cause?: unknown) {
    super('ログインできませんでした。時間をおいてもう一度お試しください');
    this.name = 'AccountLinkFailedError';
    this.cause = cause;
  }
}

/**
 * 本人確認のログイン(confirmResult)が、最初のログイン(pending)の本人と一致するかを確かめる
 * (requirements 4-1 の安全確認。このタスクの完了条件4)。
 * - メールアドレスが一致しない(どちらかが取得できない場合を含む)場合はつながない
 * - 本人確認の直後の Firebase Auth の現在のユーザーの uid が、本人確認の結果の uid と一致しない
 *   場合もつながない(本人確認の最中に別のサインインが起きていないことの確認)
 * 一致しない場合は、本人確認で入ったアカウントからサインアウトして AccountLinkFailedError を投げる。
 * 一致する場合は何もしない(呼び出し側が続けて linkPendingCredential を呼ぶ)
 */
export async function verifyAccountLinkSafety(
  pending: PendingAccountLink,
  confirmResult: { uid: string; email: string | null },
): Promise<void> {
  connectFirebaseEmulatorsIfNeeded();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const authSdk = require('@react-native-firebase/auth') as typeof RNFBAuth;
  const auth = authSdk.getAuth();

  const safe =
    pending.email !== null &&
    confirmResult.email !== null &&
    confirmResult.email === pending.email &&
    auth.currentUser?.uid === confirmResult.uid;

  if (safe) return;

  if (auth.currentUser?.uid === confirmResult.uid) {
    await authSdk.signOut(auth);
  }
  throw new AccountLinkFailedError();
}

/**
 * 最初のログインの credential を、今サインインしているアカウントにつなぐ(requirements 4-1)。
 * すでにつながっている(つなぐのに失敗した後の再試行。provider-already-linked)場合は
 * 成功として扱う(firebase-ios-sdk の AuthErrorCode.providerAlreadyLinked に対応。
 * ios/RNFBAuth/RNFBAuthHelper.m の AuthErrorCode_toJSErrorCode で確認)
 */
export async function linkPendingCredential(credential: RNFBAuth.AuthCredential): Promise<void> {
  connectFirebaseEmulatorsIfNeeded();
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const authSdk = require('@react-native-firebase/auth') as typeof RNFBAuth;
  const auth = authSdk.getAuth();
  if (!auth.currentUser) {
    throw new AccountLinkFailedError(new Error('no-current-user-to-link'));
  }

  try {
    await authSdk.linkWithCredential(auth.currentUser, credential);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    if (typeof code === 'string' && code.endsWith('provider-already-linked')) return;
    throw new AccountLinkFailedError(error);
  }
}
