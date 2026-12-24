import { error as logError } from 'firebase-functions/logger';

import type { TokenOutcome, TokenResponseShapeReason } from './tokenTransport';

/**
 * 8-13: xAuthorization(begin・complete)が HttpsError('internal') にまとめている失敗について、
 * どの段階で失敗したかを Cloud Logging に残すためのヘルパー(problem P-219)。
 *
 * 動き・返す値・HttpsError は変えない(記録の失敗自体が本処理を止めないよう、呼び出し側は
 * 失敗した段階が分かった直後、元の例外を握りつぶす/投げ直す前にこれらの関数を呼ぶ)。
 *
 * 記録してはいけないもの: Client ID・Client Secret・暗号鍵・アクセス/リフレッシュトークン・
 * code・state・PKCE の値・uid・X のユーザー名や ID・X の error_description(自由文)。
 * X 以外由来のエラーの message も記録しない(鍵の読み込みエラー等に秘密が混ざりうるため)。
 */
export type XAuthFailureStage =
  | 'config'
  | 'begin'
  | 'state-consume'
  | 'pkce'
  | 'token-exchange'
  | 'token-response-shape'
  | 'token-stage';

type GenericErrorFields = { errorClass: string; errorCode?: string | number };

/** エラーの message は記録せず、クラス名と(あれば)code 相当の値だけを記録する */
function describeError(error: unknown): GenericErrorFields {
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
 * config・begin・state-consume・pkce・token-stage の失敗を記録する。
 * 呼び出し側は、元の例外を握りつぶす/汎用化して投げ直す直前にこれを呼ぶ
 */
export function logXAuthFailure(
  stage: Exclude<XAuthFailureStage, 'token-exchange' | 'token-response-shape'>,
  error: unknown,
): void {
  try {
    logError({ event: 'x_auth_failure', stage, ...describeError(error) });
  } catch {
    // 記録自体に失敗しても本処理(X連携)は止めない
  }
}

/** RFC6749 の決まった語に一致する値だけをそのまま記録し、それ以外は 'other' にする(念のための多重防御) */
const KNOWN_OAUTH_ERROR_VALUES: readonly string[] = [
  'invalid_request', 'invalid_client', 'invalid_grant', 'unauthorized_client',
  'unsupported_grant_type', 'invalid_scope', 'access_denied', 'server_error',
  'temporarily_unavailable',
];

function sanitizedOAuthError(value: string): string {
  return KNOWN_OAUTH_ERROR_VALUES.includes(value) ? value : 'other';
}

/**
 * 8-13 (problem P-219): tokenTransport.TokenResponseShapeReason と同じ決まった語に
 * 一致する値だけをそのまま記録し、それ以外は 'other' にする(念のための多重防御)
 */
const KNOWN_SHAPE_REASON_VALUES: readonly string[] = [
  'malformed_body', 'body_too_large', 'missing_access_token', 'wrong_token_type',
  'invalid_expires_in', 'missing_refresh_token', 'invalid_scope_format', 'insufficient_scope',
];

function sanitizedShapeReason(value: TokenResponseShapeReason | undefined): string {
  if (value === undefined) return 'other';
  return KNOWN_SHAPE_REASON_VALUES.includes(value) ? value : 'other';
}

/**
 * 必須スコープ(tweet.read・tweet.write・users.read・offline.access)と、
 * media(10-3c で認可の URL に足していた任意のスコープ。10-3x で却下され今は求めないが、
 * 過去に許可されたトークンに残っていても記録できるよう許可リストはそのまま残す)だけを
 * そのまま記録し、それ以外は捨てる(多重防御)
 */
const KNOWN_SCOPE_VALUES: readonly string[] = [
  'tweet.read', 'tweet.write', 'users.read', 'offline.access', 'media',
];

function sanitizedMissingScopes(values: readonly string[] | undefined): string[] {
  if (values === undefined) return [];
  return values.filter((value) => KNOWN_SCOPE_VALUES.includes(value));
}

/**
 * X のトークン交換(tokenTransport.requestTokenOutcome)が tokens 以外を返したときに記録する。
 * TokenOutcome はもともとトークン・code・state を含まない形に絞られているため、そのまま使える。
 * 200 で受け取ったがトークンとして使えない応答(scope 不足等)は token-response-shape として分ける
 */
export function logXAuthTokenExchangeFailure(
  outcome: Exclude<TokenOutcome, { kind: 'tokens' }>,
): void {
  try {
    if (outcome.kind === 'unknown' && outcome.reason === 'invalid_response') {
      const missingScopes = sanitizedMissingScopes(outcome.missingScopes);
      logError({
        event: 'x_auth_failure',
        stage: 'token-response-shape',
        shapeReason: sanitizedShapeReason(outcome.shapeReason),
        ...(missingScopes.length > 0 ? { missingScopes } : {}),
      });
      return;
    }
    const base = { event: 'x_auth_failure' as const, stage: 'token-exchange' as const, resultKind: outcome.kind };
    if (outcome.kind === 'oauth_error') {
      logError({ ...base, httpStatusCode: outcome.status, oauthError: sanitizedOAuthError(outcome.error) });
    } else if (outcome.kind === 'http_error') {
      logError({ ...base, httpStatusCode: outcome.status });
    } else {
      logError({ ...base, reason: outcome.reason });
    }
  } catch {
    // 記録自体に失敗しても本処理(X連携)は止めない
  }
}
