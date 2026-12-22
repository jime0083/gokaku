import { Environment } from '@apple/app-store-server-library';

import type { AppleEnvironmentName } from './appleClients';

/**
 * 9-P1: requirements 11「テスト用アカウントの購入の扱い」。
 * Firestore を使わない純粋な計算のみ(値の読み書きは 9-P2 で fetchAndApplyLatestSubscriptionStatus に組み込む)。
 *
 * 延ばす条件(すべて満たすとき):
 * - API に問い合わせた環境(apiEnvironment)が SANDBOX
 * - Apple の署名付きの取引の environment が Sandbox(本番の取引を Sandbox と偽装できないよう、
 *   API の環境と署名付きの環境の両方を見る)
 * - uid が許可リスト(allowedSandboxTestUids)に含まれる
 * - 取り消し(revocationDate)がない
 *
 * 延ばすときの期限 = max(Apple の期限(expiresDate), いちばん新しい購入の日時(purchaseDate) + 30日)。
 * 取り消しがあるときは、今の作り(fetchAndApplyLatestSubscriptionStatus)と同じく
 * expiresAt = revocationDate として扱う(延ばさない。安全側)。
 */

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

export type ResolveEffectiveExpiryInput = {
  /** Apple の API(getTransactionInfo・getAllSubscriptionStatuses)に問い合わせた環境 */
  apiEnvironment: AppleEnvironmentName;
  /** Apple の署名付きの取引(JWSTransactionDecodedPayload)の environment。値は 'Sandbox' | 'Production' | 'Xcode' | 'LocalTesting' 等 */
  signedEnvironment: string | undefined;
  uid: string;
  allowedSandboxTestUids: ReadonlySet<string>;
  /** UNIX時間・ミリ秒(JWSTransactionDecodedPayload.revocationDate と同じ型) */
  revocationDate: number | null | undefined;
  /** UNIX時間・ミリ秒(JWSTransactionDecodedPayload.expiresDate と同じ型。Apple が決めた期限) */
  expiresDate: number | null | undefined;
  /** UNIX時間・ミリ秒(JWSTransactionDecodedPayload.purchaseDate と同じ型。いちばん新しい購入の日時) */
  purchaseDate: number | null | undefined;
  /** 今の時刻(UNIX時間・ミリ秒) */
  now: number;
};

export type ResolveEffectiveExpiryResult = {
  /** 確定した期限(UNIX時間・ミリ秒) */
  expiresAt: number;
  status: 'active' | 'expired';
  /** テスト用アカウントの延長によって expiresAt が Apple の値(取り消し ?? Apple の期限)から変わったか */
  extended: boolean;
};

function toTimestampOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * 課金の有効期限を決める。requirements 3-4(取り消しはその時点で課金切れ)の通常の作りに、
 * requirements 11(テスト用アカウントは Sandbox の購入を30日有効とみなす)を重ねる。
 *
 * revocationDate・expiresDate のどちらも指定されていない状態(=延長の条件も満たさない状態)で
 * 呼ばれた場合は、呼び出し側の前提が崩れているため Error を投げる(fail-closed。
 * fetchAndApplyLatestSubscriptionStatus は現状、revocationDate ?? expiresDate が null の時点で
 * この関数を呼ぶ前に弾いているため、通常の呼び出しでは発生しない)。
 */
export function resolveEffectiveExpiry(input: ResolveEffectiveExpiryInput): ResolveEffectiveExpiryResult {
  const revocationAt = toTimestampOrNull(input.revocationDate);
  const appleExpiresAt = toTimestampOrNull(input.expiresDate);
  const purchaseAt = toTimestampOrNull(input.purchaseDate);

  // 今の作り(取り消しがあればその日時で切れる)と同じ、延長しないときの基準値
  const baseExpiresAt = revocationAt ?? appleExpiresAt;

  const isExtensionEligible =
    revocationAt === null
    && input.apiEnvironment === 'SANDBOX'
    && input.signedEnvironment === Environment.SANDBOX
    && input.allowedSandboxTestUids.has(input.uid)
    && purchaseAt !== null;

  let expiresAt: number;
  if (isExtensionEligible) {
    const extendedCandidate = purchaseAt! + THIRTY_DAYS_MS;
    expiresAt = appleExpiresAt !== null ? Math.max(appleExpiresAt, extendedCandidate) : extendedCandidate;
  } else if (baseExpiresAt !== null) {
    expiresAt = baseExpiresAt;
  } else {
    throw new Error('resolveEffectiveExpiry: revocationDate・expiresDate のいずれも指定されていません');
  }

  const extended = expiresAt !== baseExpiresAt;
  const status: 'active' | 'expired' = input.now < expiresAt ? 'active' : 'expired';

  return { expiresAt, status, extended };
}
