/**
 * 「OK、登録する」からの登録の流れ(3-5c-2・3-11c。requirements 4-1「ログイン後のデータの作成とデバイストークン」・
 * 「ログインの方法」(2026-12-07。problem P-203)・4-5「登録〜X連携」の 1)。
 * ペース確認画面(src/app/onboarding/pace.tsx)がこの関数だけを呼ぶ。
 *
 * 順序: 選んだ方法(method。google/apple)でログイン(すでにログイン中なら飛ばす)
 * → users/{uid} の作成(ensureUserDocument)
 * → 目標の保存(saveGoal。成功したら一時保存(3-1)も saveGoal が消す)→ デバイストークンの発行(ensureDeviceToken)。
 *
 * 失敗時の扱い(requirements 4-5, 2026-11-23 決定): 入力(一時保存)は消さず、ログインした状態のまま返す。
 * そのため、もう一度呼ぶと(uid が既にある)ログインを飛ばして ensureUserDocument からやり直す
 *
 * 表示文言の振り分け:
 * - ログイン(signInWithGoogle・signInWithApple)のキャンセル・失敗・通信不可は、それぞれの
 *   エラークラスのままにする(画面側(pace.tsx): キャンセルは無表示、ほかは error.message を表示。
 *   Google・Apple とも requirements 4-1 により文言は同じ)
 * - 目標の保存(saveGoal。Firestore のトランザクション)の失敗のうち、ActiveGoalAlreadyExistsError
 *   (ログインした Apple アカウントに登録済みの目標があった)はラップせずそのまま投げる。
 *   saveGoal は書き込み前に例外を投げるため、新規の保存で既存の目標を上書きすることはない。
 *   呼び出し側(画面。src/app/onboarding/pace.tsx)が、登録済みの目標があったときの確認
 *   (requirements 4-5。「入れ替える」/「今の目標のまま続ける」)を表示し、
 *   replaceGoalOnConflict・keepExistingGoal(このファイルの下)のいずれかを呼ぶ
 * - GoalRejectedByServerError(端末の日付・時刻のずれでサーバーに拒否された)だけ専用の文言
 *   (REGISTER_DATE_ERROR)にする。それ以外は isCommunicationFailureCode(code が 'unavailable'・
 *   'deadline-exceeded' で終わるか。Firestore は `firestore/` の接頭辞付きで返る。
 *   node_modules/@react-native-firebase/firestore/ios/RNFBFirestore/RNFBFirestoreCommon.m の
 *   getCodeAndMessage で確認)で「通信できない」/「そのほか」を分ける
 * - users/{uid} の作成(ensureUserDocument。Cloud Functions の Callable)の失敗は、
 *   isEnsureUserDocumentCommunicationFailure で分ける:
 *   - 「通信できない」: isCommunicationFailureCode に加えて、code が 'unknown' の場合も含む。
 *     理由: ensureUserAccountCallable.ts の publicError はサーバーから 'unknown' を返さない
 *     (failed-precondition・resource-exhausted・unauthenticated・internal・invalid-argument のみ)。
 *     iOS で機内モード等の非タイムアウトの通信断のとき、firebase-ios-sdk の Functions.swift の
 *     processedError(fromResponseError:)(676-691行付近)はタイムアウトだけを deadlineExceeded に
 *     変換し、ほかの NSURLErrorDomain(NSURLErrorNotConnectedToInternet 等)はそのまま返す。
 *     RNFBFunctionsCallHandler.swift の getErrorCodeName は domain が "com.firebase.functions" の
 *     ときだけ変換するため、NSURLErrorDomain は UNKNOWN(JS の HttpsErrorCode で 'unknown')になる。
 *     そのためこの呼び出しで 'unknown' を受け取るのはクライアント側の通信の失敗だけと判断できる
 *     (いずれも firebase-ios-sdk(Xcode の SourcePackages/checkouts)・node_modules の実コードで確認)
 *   - 「そのほか」: 上以外(failed-precondition・resource-exhausted・unauthenticated・internal・
 *     code のない例外。code のない例外は通信の失敗と判断できないため含めない)。これらは
 *     電波の良い場所で再試行しても直らないため
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { getCurrentUid } from '@/config/firebase';
import { signInWithApple } from '@/features/account/appleSignIn';
import { ensureUserDocument } from '@/features/account/ensureUserDocument';
import { createEnsureUserDocumentDeps } from '@/features/account/ensureUserDocumentDeps';
import { signInWithGoogle } from '@/features/account/googleSignIn';
import { purgeForeignLocalAccountData } from '@/features/account/localAccountData';
import { purgeForeignNativeAccountData } from '@/features/account/nativeAccountPurge';
import { ensureDeviceToken } from '@/features/deviceToken/ensureDeviceToken';
import { clearOnboardingDraft } from '@/features/onboarding/storage';
import type { GoalReplacementDraft } from '@/features/onboarding/replacementStorage';
import type { OnboardingDraft } from '@/features/onboarding/types';

import { ReplacementMeasuringError, submitGoalReplacement } from './goalReplacementFlow';
import { createGoalFirestoreDeps } from './goalFirestoreDeps';
import { ActiveGoalAlreadyExistsError, GoalRejectedByServerError, saveGoal } from './saveGoal';

/** requirements 4-5(2026-11-23 決定)の文言そのまま */
export const REGISTER_COMMUNICATION_ERROR = '通信できませんでした。電波の良い場所で再度お試しください';
export const REGISTER_DATE_ERROR = '登録できませんでした。端末の日付と時刻が正しいか確認してください';
export const REGISTER_OTHER_ERROR = '登録できませんでした。時間をおいてもう一度お試しください';

/** requirements 4-1「ログインの方法」(2026-12-07。problem P-203)で選べる2つの方法 */
export type SignInMethod = 'google' | 'apple';

/**
 * ログインより後(users/{uid} の作成・目標の保存)で起きた失敗(requirements 4-5)。
 * message はそのまま画面に表示する文言(上の3定数のいずれか)
 */
export class RegisterGoalError extends Error {
  readonly cause: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'RegisterGoalError';
    this.cause = cause;
  }
}

/**
 * クライアントがサーバーに到達できなかった(通信できなかった)ことを表すコードか。
 * Firestore(@react-native-firebase/firestore)は `${namespace}/${code}` 形式(例: 'firestore/unavailable'。
 * saveGoal.ts の isPermissionDeniedError と同じ理由)、Functions(@react-native-firebase/functions)の
 * HttpsError は接頭辞なし(例: 'unavailable')で返る。どちらも suffix 一致で検出できる
 */
export function isCommunicationFailureCode(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && (code.endsWith('unavailable') || code.endsWith('deadline-exceeded'));
}

/**
 * ensureUserDocument(Callable)専用の通信失敗判定。isCommunicationFailureCode に加えて、
 * code が 'unknown' の場合も通信の失敗として扱う(上のファイル冒頭コメントに根拠を記載)。
 * saveGoal(Firestore)側では使わない(Firestore の 'unknown' はこの根拠が成り立たないため)
 */
function isEnsureUserDocumentCommunicationFailure(error: unknown): boolean {
  if (isCommunicationFailureCode(error)) return true;
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'unknown';
}

/** 選んだ方法(method)でログインする(signInWithGoogle・signInWithApple のどちらかを呼ぶだけ) */
function performSignIn(method: SignInMethod): Promise<{ uid: string }> {
  return method === 'google' ? signInWithGoogle() : signInWithApple();
}

/**
 * 「OK、登録する」を押したときに呼ぶ。すでにログイン中(getCurrentUid がある)なら
 * ログイン(method で選んだ方法)を飛ばす(保存の失敗の後にもう一度呼ばれた場合)。
 * ログインのエラー(GoogleSignInCancelledError・AppleSignInCancelledError 等)は
 * そのまま投げる(呼び出し側の画面が表示を分ける)
 */
export async function registerGoal(draft: OnboardingDraft, now: number, method: SignInMethod): Promise<void> {
  let uid = getCurrentUid();
  if (!uid) {
    const result = await performSignIn(method);
    uid = result.uid;
  }

  // ログイン中のアカウント以外の端末の記録(他アカウント・legacy)を使う前に消す
  // (requirements 3-2「端末内の記録の持ち主」2026-11-29 決定。problem P-179・P-194)。
  // onboarding:draft:v1(今回の入力の一時保存)は対象外(localAccountData.ts のコメント参照)。
  // ネイティブ側(App Group・Keychain・通知・ライブアクティビティ)も同じ地点で消す(problem P-196。3-7e)
  try {
    const signedInUid = uid;
    await purgeForeignLocalAccountData(
      signedInUid,
      AsyncStorage,
      async () => {
        if (getCurrentUid() !== signedInUid) throw new Error('uid-changed');
      },
    );
    await purgeForeignNativeAccountData(signedInUid);
  } catch (error) {
    throw new RegisterGoalError(REGISTER_OTHER_ERROR, error);
  }

  try {
    await ensureUserDocument(createEnsureUserDocumentDeps());
  } catch (error) {
    throw new RegisterGoalError(
      isEnsureUserDocumentCommunicationFailure(error) ? REGISTER_COMMUNICATION_ERROR : REGISTER_OTHER_ERROR,
      error,
    );
  }

  try {
    await saveGoal(
      { ...createGoalFirestoreDeps(), clearOnboardingDraft },
      { uid, draft, now },
    );
  } catch (error) {
    if (error instanceof ActiveGoalAlreadyExistsError) {
      // 登録済みの目標があった(requirements 4-5)。画面側が確認を表示する(ラップしない)
      throw error;
    }
    if (error instanceof GoalRejectedByServerError) {
      throw new RegisterGoalError(REGISTER_DATE_ERROR, error);
    }
    throw new RegisterGoalError(
      isCommunicationFailureCode(error) ? REGISTER_COMMUNICATION_ERROR : REGISTER_OTHER_ERROR,
      error,
    );
  }

  await ensureDeviceToken();
}

/**
 * requirements 4-5(2026-11-23 決定)の「入れ替える」: 既存の目標の入れ替えの処理
 * (goalReplacementFlow.ts の submitGoalReplacement。6-3a と同じコア)で今回の入力を新しい目標にする。
 * 計測中かの判定(assertReplacementStopped)・途中失敗からの再開(record.committedGoalId)は
 * submitGoalReplacement の既存の前提のまま。失敗時は呼び出し側(画面)が record をそのまま保持して
 * 再試行できるよう、受け取った record を変更せず(submitGoalReplacement 自身が record を書き換える)、
 * 失敗の文言だけを 3-5c-2 の保存の失敗と同じ3種(通信・日付・そのほか)に振り分ける。
 * 計測中(ReplacementMeasuringError)はそのまま投げる(既存の前提の文言を画面にそのまま出す)
 */
export async function replaceGoalOnConflict(record: GoalReplacementDraft, now: number): Promise<void> {
  try {
    await submitGoalReplacement(record, now);
  } catch (error) {
    if (error instanceof ReplacementMeasuringError) {
      throw error;
    }
    if (error instanceof GoalRejectedByServerError) {
      throw new RegisterGoalError(REGISTER_DATE_ERROR, error);
    }
    throw new RegisterGoalError(
      isCommunicationFailureCode(error) ? REGISTER_COMMUNICATION_ERROR : REGISTER_OTHER_ERROR,
      error,
    );
  }

  await clearOnboardingDraft();
  await ensureDeviceToken();
}

/**
 * requirements 4-5 の「今の目標のまま続ける」: 今回の入力(一時保存)を端末から消し、
 * デバイストークンを発行する。行き先(ホーム/課金画面)は呼び出し側(画面)が
 * router.replace('/paywall') を呼び、既存の起動時の判定(SubscriptionBoundary)に任せる
 */
export async function keepExistingGoal(): Promise<void> {
  await clearOnboardingDraft();
  await ensureDeviceToken();
}
