/**
 * Google でログインした人のアカウント削除の本人確認・連携の解除(3-11e。requirements 4-1・4-7。
 * problem P-203)。appleAccountAdapter.ts と同じ形(現在のユーザーを expectedUid に束縛し、各 await の
 * 前後で束縛を確かめる)で、GoogleSignin.signIn() による本人確認と GoogleSignin.revokeAccess() による
 * 連携の解除を行う。
 *
 * - GoogleSignin.revokeAccess()(ネイティブの disconnectWithCompletion)は、Google にログインしていない
 *   状態(直前の signIn が失敗した場合を含む)でも、保存済みトークンの有無に関わらず成功として扱われる
 *   (ios/Pods/GoogleSignIn/GoogleSignIn/Sources/GIDSignIn.m の disconnectWithCompletion:
 *   トークンが無ければ signOut して completion(nil) を返すだけで、エラーにはならない)。
 *   このため本人確認(reauthenticateWithCredential)が成功した直後に呼ぶ限り、呼び出し前に
 *   追加のログイン状態確認は不要。
 *
 * Google または Firebase への失敗・キャンセルは appleAccountAdapter.ts と同じく単一のエラーに正規化し、
 * SDK のエラー内容・credential を外に漏らさない。
 *
 * revokeIfLinked(3-11e-2。requirements 4-1「Apple を選んで本人確認した場合の Google の連携」)は、
 * 本人確認を Apple 側で済ませたあとに呼ぶ想定で、新たな signIn() は行わず、GoogleSignin.hasPreviousSignIn()
 * (ios/Pods/GoogleSignIn/GoogleSignIn/Sources/GIDSignIn.m の hasPreviousSignIn: keychain を直接見るだけで
 * configure 前でも動く)で端末に残っているかだけを確かめ、残っている場合だけ revokeAccess() で解除する。
 */
import type * as RNFBAuth from '@react-native-firebase/auth';
import type * as RNGoogleSignin from '@react-native-google-signin/google-signin';

import { connectFirebaseEmulatorsIfNeeded } from '@/config/firebase';

const GOOGLE_ACCOUNT_ACTION_ERROR = 'google-account-action-failed';

export type GoogleAccountAdapter = Readonly<{
  reauthenticateAndRevoke: (expectedUid: string) => Promise<void>;
  /**
   * requirements 4-1「Apple を選んで本人確認した場合の Google の連携」(2026-12-08 決定。3-11e-2)。
   * Google のログインが端末に残っていなければ何もしない(解除せず、失敗にもしない)。
   * 残っていれば revokeAccess() で解除する。本人確認は Apple 側で済んでいるため、ここでは
   * GoogleSignin.signIn() による新たなログイン・reauthenticateWithCredential は行わない。
   * GoogleSignin.configure() も呼ばない(hasPreviousSignIn・revokeAccess は configure 前でも動く。
   * 3-11e で確認した disconnectWithCompletion・hasPreviousSignIn の実装は keychain を直接見るだけで、
   * configure が設定する clientID に依存しない)。
   */
  revokeIfLinked: (expectedUid: string) => Promise<void>;
}>;

async function reauthenticateAndRevoke(expectedUid: string): Promise<void> {
  try {
    if (!expectedUid) throw new Error(GOOGLE_ACCOUNT_ACTION_ERROR);

    connectFirebaseEmulatorsIfNeeded();
    // Load native SDKs only when the adapter is invoked.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const authSdk = require('@react-native-firebase/auth') as typeof RNFBAuth;
    const auth = authSdk.getAuth();

    function boundUser() {
      const user = auth.currentUser;
      if (!user || user.uid !== expectedUid) {
        throw new Error(GOOGLE_ACCOUNT_ACTION_ERROR);
      }
      return user;
    }

    boundUser();

    const googleSigninSdk =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@react-native-google-signin/google-signin') as typeof RNGoogleSignin;
    const { GoogleSignin, isCancelledResponse } = googleSigninSdk;

    GoogleSignin.configure();
    const response = await GoogleSignin.signIn();
    boundUser();

    if (isCancelledResponse(response)) {
      throw new Error(GOOGLE_ACCOUNT_ACTION_ERROR);
    }

    const idToken = response.data.idToken;
    if (typeof idToken !== 'string' || idToken.trim().length === 0) {
      throw new Error(GOOGLE_ACCOUNT_ACTION_ERROR);
    }

    const credential = authSdk.GoogleAuthProvider.credential(idToken);
    // Use the current SDK User for this UID. RNFB may replace User objects.
    const result = await authSdk.reauthenticateWithCredential(boundUser(), credential);
    boundUser();
    if (result.user.uid !== expectedUid) {
      throw new Error(GOOGLE_ACCOUNT_ACTION_ERROR);
    }

    await GoogleSignin.revokeAccess();
    boundUser();
  } catch {
    // Never expose SDK errors, credentials, or cancellation details to callers.
    throw new Error(GOOGLE_ACCOUNT_ACTION_ERROR);
  }
}

async function revokeIfLinked(expectedUid: string): Promise<void> {
  try {
    if (!expectedUid) throw new Error(GOOGLE_ACCOUNT_ACTION_ERROR);

    connectFirebaseEmulatorsIfNeeded();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const authSdk = require('@react-native-firebase/auth') as typeof RNFBAuth;
    const auth = authSdk.getAuth();

    function boundUser() {
      const user = auth.currentUser;
      if (!user || user.uid !== expectedUid) {
        throw new Error(GOOGLE_ACCOUNT_ACTION_ERROR);
      }
      return user;
    }

    boundUser();

    const googleSigninSdk =
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('@react-native-google-signin/google-signin') as typeof RNGoogleSignin;
    const { GoogleSignin } = googleSigninSdk;

    if (!GoogleSignin.hasPreviousSignIn()) {
      // 端末に Google のログインが残っていない。requirements 4-1 の決定どおり解除せずに進める。
      boundUser();
      return;
    }

    await GoogleSignin.revokeAccess();
    boundUser();
  } catch {
    // Never expose SDK errors, credentials, or cancellation details to callers.
    throw new Error(GOOGLE_ACCOUNT_ACTION_ERROR);
  }
}

export const googleAccountAdapter: GoogleAccountAdapter = Object.freeze({
  reauthenticateAndRevoke,
  revokeIfLinked,
});
