import { error as logError, info as logInfo } from 'firebase-functions/logger';

import { APIException } from '@apple/app-store-server-library';

import type { AppleEnvironmentName } from './appleClients';

/**
 * 8-11: verifyApplePurchase・appleServerNotification(fetchAndApplyLatestSubscriptionStatus 経由)が
 * 共有する、失敗した段階を Cloud Logging に残すためのヘルパー(problem P-218)。
 *
 * 動き・返す値・HttpsError は変えない(記録の失敗自体が本処理を止めないよう、呼び出し側は必ず
 * VerifyApplePurchaseError・internal を構築/送出する直前にこれらの関数を呼ぶ)。
 *
 * 記録してはいけないもの: 鍵・Key ID・Issuer ID・JWS・トークン・取引番号(transactionId・
 * originalTransactionId)・uid・メール。Apple 以外由来のエラーの message も記録しない
 * (鍵の読み込みエラー等に秘密が混ざりうるため)。Apple の APIException の errorMessage・
 * httpStatusCode・apiError(いずれも Apple が返した値そのもの)だけは記録してよい。
 */
export type VerifyPurchaseStage =
  | 'rate-limit'
  | 'production-get-transaction'
  | 'sandbox-get-transaction'
  | 'first-verify'
  | 'first-verify-product'
  | 'first-verify-account-token'
  | 'first-verify-original-transaction-id'
  | 'ownership'
  | 'get-subscription-statuses'
  | 'latest-transaction-missing'
  | 'second-verify'
  | 'expiry-or-product'
  | 'unexpected';

type GenericErrorFields = { errorClass: string; errorCode?: string | number };

/** Apple 以外由来のエラー: message は記録せず、クラス名と(あれば)code 相当の値だけを記録する */
function describeNonAppleError(error: unknown): GenericErrorFields {
  if (!(error instanceof Error)) {
    return { errorClass: typeof error };
  }
  const withCode = error as { code?: unknown; status?: unknown; reason?: unknown };
  const code = withCode.code ?? withCode.status ?? withCode.reason;
  if (typeof code === 'string' || typeof code === 'number') {
    return { errorClass: error.constructor.name, errorCode: code };
  }
  return { errorClass: error.constructor.name };
}

/**
 * VerifyApplePurchaseError・HttpsError('internal', ...) を構築/送出する直前に呼ぶ。
 * 記録自体が失敗しても購入の確認処理は止めない
 */
export function logVerifyPurchaseFailure(
  stage: VerifyPurchaseStage,
  error: unknown,
  environment?: AppleEnvironmentName,
): void {
  try {
    const base: Record<string, unknown> = { event: 'apple_verify_failure', stage };
    if (environment) {
      base.environment = environment;
    }
    if (error instanceof APIException) {
      logError({
        ...base,
        httpStatusCode: error.httpStatusCode,
        ...(typeof error.apiError === 'number' ? { apiError: error.apiError } : {}),
        ...(typeof error.errorMessage === 'string' ? { errorMessage: error.errorMessage } : {}),
      });
      return;
    }
    logError({ ...base, ...describeNonAppleError(error) });
  } catch {
    // 記録自体に失敗しても本処理(購入の確認)は止めない
  }
}

/** 本番が Sandbox フォールバックを許す理由(problem P-218 の 401 を含む) */
export type VerifyPurchaseSandboxFallbackReason = 'not-found' | 'unauthorized';

/**
 * Production で 404 TRANSACTION_ID_NOT_FOUND、または 401(未公開のアプリ。problem P-218)となり
 * Sandbox へ進むときに1行だけ記録する(失敗ではない)
 */
export function logVerifyPurchaseSandboxFallback(reason: VerifyPurchaseSandboxFallbackReason, httpStatusCode: number): void {
  try {
    logInfo({ event: 'apple_verify_sandbox_fallback', stage: 'sandbox-get-transaction', reason, httpStatusCode });
  } catch {
    // noop
  }
}

/** 購入の確認が成功したときに段階と結果を1行だけ記録する */
export function logVerifyPurchaseSuccess(status: 'active' | 'expired', environment: AppleEnvironmentName): void {
  try {
    logInfo({ event: 'apple_verify_success', stage: 'verify-success', status, environment });
  } catch {
    // noop
  }
}

/**
 * 9-P2: requirements 11「テスト用アカウントの購入の扱い」。resolveEffectiveExpiry が
 * 延長した(extended: true)ときに1行だけ記録する。uid・取引ID(originalTransactionId)は含めない
 */
export function logVerifyPurchaseSandboxExtension(environment: AppleEnvironmentName): void {
  try {
    logInfo({ event: 'apple_verify_sandbox_test_extension', stage: 'verify-success', environment });
  } catch {
    // noop
  }
}
