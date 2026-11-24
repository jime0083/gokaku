/**
 * 「OK、登録する」からの登録の流れ(3-5c-2。requirements 4-1「ログイン後のデータの作成とデバイストークン」・
 * 4-5「登録〜X連携」の 1)。ペース確認画面(src/app/onboarding/pace.tsx)がこの関数だけを呼ぶ。
 *
 * 順序: Sign in with Apple(すでにログイン中なら飛ばす)→ users/{uid} の作成(ensureUserDocument)
 * → 目標の保存(saveGoal。成功したら一時保存(3-1)も saveGoal が消す)→ デバイストークンの発行(ensureDeviceToken)。
 *
 * 失敗時の扱い(requirements 4-5, 2026-11-23 決定): 入力(一時保存)は消さず、ログインした状態のまま返す。
 * そのため、もう一度呼ぶと(uid が既にある)Apple のログインを飛ばして ensureUserDocument からやり直す
 *
 * 表示文言の振り分け:
 * - Sign in with Apple のキャンセル・失敗・通信不可は signInWithApple(appleSignIn.ts)のエラークラスの
 *   ままにする(画面側(3-5b-2 の index.tsx と同じ扱い): キャンセルは無表示、ほかは error.message を表示)
 * - 目標の保存(saveGoal。Firestore のトランザクション)の失敗は、GoalRejectedByServerError(端末の日付・
 *   時刻のずれでサーバーに拒否された)だけ専用の文言(REGISTER_DATE_ERROR)にする。それ以外は
 *   isCommunicationFailureCode(code が 'unavailable'・'deadline-exceeded' で終わるか。Firestore は
 *   `firestore/` の接頭辞付きで返る。node_modules/@react-native-firebase/firestore/ios/RNFBFirestore/
 *   RNFBFirestoreCommon.m の getCodeAndMessage で確認)で「通信できない」/「そのほか」(ActiveGoalAlready
 *   ExistsError を含む)を分ける。saveGoal は書き込み前に例外を投げるため、新規の保存で既存の目標
 *   (ActiveGoalAlreadyExistsError のケース)を上書きすることはない(登録済みの目標があった場合の
 *   確認の表示は 3-5c-3 で作る)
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
import { getCurrentUid } from '@/config/firebase';
import { signInWithApple } from '@/features/account/appleSignIn';
import { ensureUserDocument } from '@/features/account/ensureUserDocument';
import { createEnsureUserDocumentDeps } from '@/features/account/ensureUserDocumentDeps';
import { ensureDeviceToken } from '@/features/deviceToken/ensureDeviceToken';
import { clearOnboardingDraft } from '@/features/onboarding/storage';
import type { OnboardingDraft } from '@/features/onboarding/types';

import { createGoalFirestoreDeps } from './goalFirestoreDeps';
import { GoalRejectedByServerError, saveGoal } from './saveGoal';

/** requirements 4-5(2026-11-23 決定)の文言そのまま */
export const REGISTER_COMMUNICATION_ERROR = '通信できませんでした。電波の良い場所で再度お試しください';
export const REGISTER_DATE_ERROR = '登録できませんでした。端末の日付と時刻が正しいか確認してください';
export const REGISTER_OTHER_ERROR = '登録できませんでした。時間をおいてもう一度お試しください';

/**
 * Sign in with Apple より後(users/{uid} の作成・目標の保存)で起きた失敗(requirements 4-5)。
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
function isCommunicationFailureCode(error: unknown): boolean {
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

/**
 * 「OK、登録する」を押したときに呼ぶ。すでにログイン中(getCurrentUid がある)なら
 * Sign in with Apple を飛ばす(保存の失敗の後にもう一度呼ばれた場合)。
 * Apple のエラー(AppleSignInCancelledError・AppleSignInFailedError・AppleSignInNetworkError)は
 * そのまま投げる(呼び出し側の画面が表示を分ける)
 */
export async function registerGoal(draft: OnboardingDraft, now: number): Promise<void> {
  let uid = getCurrentUid();
  if (!uid) {
    const result = await signInWithApple();
    uid = result.uid;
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
