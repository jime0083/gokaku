import { error as logError } from 'firebase-functions/logger';

import type { CallableRequest } from 'firebase-functions/v2/https';

import {
  createAuthorizationFlow,
  type AuthorizationFlow,
  type AuthorizationFlowDeps,
} from '../authorizationFlow';
import { AuthorizationConfigError } from '../config';
import { handleAuthorizationRequest } from '../authorizationCallable';
import { logXAuthFailure, logXAuthTokenExchangeFailure } from '../authorizationLogging';
import type { StateStore } from '../stateStore';
import type { TokenFetch, TokenOutcome } from '../tokenTransport';

/**
 * 8-13: xAuthorization(begin・complete)の失敗した段階が Cloud Logging に記録されることのテスト
 * (problem P-219)。返す値・HttpsError 自体は変わらないこと(動作そのもの)は既存の
 * authorizationFlow.test.ts・authorizationCallable.test.ts で確認済み。ここでは記録の内容
 * (stage・エラーの種類・結果の種類)と、記録に秘密・トークン・code・state・uid が混ざらないことだけを確認する
 */
jest.mock('firebase-functions/logger', () => ({ info: jest.fn(), error: jest.fn() }));

const UID = 'logging-flow-user';
const REDIRECT = 'https://example.test/callback';
const SCOPE = 'tweet.read tweet.write users.read offline.access';
const PRIVATE_CLIENT_ID = 'client-id-PRIVATE';
const PRIVATE_CLIENT_SECRET = 'client-secret-PRIVATE';
const PRIVATE_STATE = 'state-PRIVATE-value';
const PRIVATE_CODE = 'code-PRIVATE-value';
const PRIVATE_ACCESS_TOKEN = 'access-token-PRIVATE';
const PRIVATE_REFRESH_TOKEN = 'refresh-token-PRIVATE';
const PRIVATE_VALUES = [
  UID, PRIVATE_CLIENT_ID, PRIVATE_CLIENT_SECRET, PRIVATE_STATE, PRIVATE_CODE,
  PRIVATE_ACCESS_TOKEN, PRIVATE_REFRESH_TOKEN,
];

function fixture() {
  const start: jest.MockedFunction<StateStore['start']> = jest.fn().mockResolvedValue(undefined);
  const consume: jest.MockedFunction<StateStore['consume']> = jest.fn()
    .mockImplementation(async () => start.mock.calls[0][0].pkceVerifier);
  const fetch: jest.MockedFunction<TokenFetch> = jest.fn().mockImplementation(async () =>
    new Response(JSON.stringify({
      access_token: PRIVATE_ACCESS_TOKEN,
      refresh_token: PRIVATE_REFRESH_TOKEN,
      token_type: 'bearer',
      expires_in: 7200,
      scope: SCOPE,
    })));
  const stage: jest.MockedFunction<AuthorizationFlowDeps['stage']> = jest.fn().mockResolvedValue(undefined);
  const deps: AuthorizationFlowDeps = {
    stateStore: { start, consume },
    fetch,
    credentials: { clientId: PRIVATE_CLIENT_ID, clientSecret: PRIVATE_CLIENT_SECRET },
    redirectUri: REDIRECT,
    stateTtlMs: 123456,
    now: () => 1800000000000,
    stage,
  };
  return { deps, start, consume, fetch, stage };
}

function callableRequest(data: unknown): Pick<CallableRequest<unknown>, 'auth' | 'data'> {
  return { data, auth: { uid: UID } } as Pick<CallableRequest<unknown>, 'auth' | 'data'>;
}

/** logger.error への全呼び出しの中に、指定した秘密情報の文字列が1つも出ていないことを確かめる */
function assertNoSecretsLogged(): void {
  const serialized = JSON.stringify((logError as jest.Mock).mock.calls);
  for (const secret of PRIVATE_VALUES) {
    expect(serialized).not.toContain(secret);
  }
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe('8-13 authorizationFlow の段階ごとの記録(problem P-219)', () => {
  it('begin で stateStore.start が失敗すると stage=begin で記録する', async () => {
    const f = fixture();
    f.start.mockRejectedValue(new Error('firestore down'));
    const flow = createAuthorizationFlow(f.deps);

    await expect(flow.begin(UID)).rejects.toThrow('X authorization flow failed');

    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'begin', errorClass: 'Error',
    });
    assertNoSecretsLogged();
  });

  it('complete で stateStore.consume が失敗すると stage=state-consume で記録する', async () => {
    const f = fixture();
    await flowBegin(f);
    f.consume.mockRejectedValue(new Error('firestore down'));
    const flow = createAuthorizationFlow(f.deps);

    await expect(flow.complete(UID, { state: PRIVATE_STATE, code: PRIVATE_CODE }))
      .rejects.toThrow('X authorization flow failed');

    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'state-consume', errorClass: 'Error',
    });
    expect(f.fetch).not.toHaveBeenCalled();
    assertNoSecretsLogged();
  });

  it('consume が壊れた verifier を返すと stage=pkce で記録する', async () => {
    const f = fixture();
    f.consume.mockResolvedValue('not-a-valid-pkce-verifier');
    const flow = createAuthorizationFlow(f.deps);

    await expect(flow.complete(UID, { state: PRIVATE_STATE, code: PRIVATE_CODE }))
      .rejects.toThrow('X authorization flow failed');

    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'pkce', errorClass: 'Error',
    });
    expect(f.fetch).not.toHaveBeenCalled();
    assertNoSecretsLogged();
  });

  it('トークン交換で通信が失敗(network)すると stage=token-exchange・resultKind=unknown・reason=network で記録する', async () => {
    const f = fixture();
    await flowBegin(f);
    f.fetch.mockRejectedValue(new Error('network down'));
    const flow = createAuthorizationFlow(f.deps);

    await expect(flow.complete(UID, { state: PRIVATE_STATE, code: PRIVATE_CODE }))
      .rejects.toThrow('X authorization flow failed');

    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'token-exchange', resultKind: 'unknown', reason: 'network',
    });
    expect(f.stage).not.toHaveBeenCalled();
    assertNoSecretsLogged();
  });

  it('X が OAuth のエラー(invalid_grant)を返すと stage=token-exchange・HTTP status・OAuth の error を記録する', async () => {
    const f = fixture();
    await flowBegin(f);
    f.fetch.mockResolvedValue(new Response(JSON.stringify({
      error: 'invalid_grant', error_description: PRIVATE_CODE,
    }), { status: 400 }));
    const flow = createAuthorizationFlow(f.deps);

    await expect(flow.complete(UID, { state: PRIVATE_STATE, code: PRIVATE_CODE }))
      .rejects.toThrow('X authorization flow failed');

    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'token-exchange', resultKind: 'oauth_error',
      httpStatusCode: 400, oauthError: 'invalid_grant',
    });
    assertNoSecretsLogged();
  });

  it('X が200以外で本文もエラー語を含まないと stage=token-exchange・resultKind=http_error・status を記録する', async () => {
    const f = fixture();
    await flowBegin(f);
    f.fetch.mockResolvedValue(new Response('not-json', { status: 500 }));
    const flow = createAuthorizationFlow(f.deps);

    await expect(flow.complete(UID, { state: PRIVATE_STATE, code: PRIVATE_CODE }))
      .rejects.toThrow('X authorization flow failed');

    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'token-exchange', resultKind: 'http_error', httpStatusCode: 500,
    });
    assertNoSecretsLogged();
  });

  it('200だが応答の形が使えない(scope不足)と stage=token-response-shape・shapeReason=insufficient_scope・不足した scope を記録する', async () => {
    const f = fixture();
    await flowBegin(f);
    f.fetch.mockResolvedValue(new Response(JSON.stringify({
      access_token: PRIVATE_ACCESS_TOKEN, refresh_token: PRIVATE_REFRESH_TOKEN,
      token_type: 'bearer', expires_in: 7200, scope: 'tweet.read',
    })));
    const flow = createAuthorizationFlow(f.deps);

    await expect(flow.complete(UID, { state: PRIVATE_STATE, code: PRIVATE_CODE }))
      .rejects.toThrow('X authorization flow failed');

    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'token-response-shape',
      shapeReason: 'insufficient_scope',
      missingScopes: ['tweet.write', 'users.read', 'offline.access'],
    });
    assertNoSecretsLogged();
  });

  it.each<[string, unknown, string]>([
    ['access_token が無い', { token_type: 'bearer', expires_in: 7200, scope: SCOPE }, 'missing_access_token'],
    ['token_type が bearer ではない', {
      access_token: PRIVATE_ACCESS_TOKEN, token_type: 'MAC', expires_in: 7200, scope: SCOPE,
    }, 'wrong_token_type'],
    ['expires_in が整数ではない', {
      access_token: PRIVATE_ACCESS_TOKEN, token_type: 'bearer', expires_in: 0.5, scope: SCOPE,
    }, 'invalid_expires_in'],
    ['refresh_token が無い', {
      access_token: PRIVATE_ACCESS_TOKEN, token_type: 'bearer', expires_in: 7200, scope: SCOPE,
    }, 'missing_refresh_token'],
    ['scope の形が不正', {
      access_token: PRIVATE_ACCESS_TOKEN, refresh_token: PRIVATE_REFRESH_TOKEN,
      token_type: 'bearer', expires_in: 7200, scope: `${SCOPE}\t`,
    }, 'invalid_scope_format'],
  ])('%s と stage=token-response-shape・shapeReason=%s で記録する(不足scopeの記録なし)', async (
    _label, body, expectedReason,
  ) => {
    const f = fixture();
    await flowBegin(f);
    f.fetch.mockResolvedValue(new Response(JSON.stringify(body)));
    const flow = createAuthorizationFlow(f.deps);

    await expect(flow.complete(UID, { state: PRIVATE_STATE, code: PRIVATE_CODE }))
      .rejects.toThrow('X authorization flow failed');

    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'token-response-shape', shapeReason: expectedReason,
    });
    assertNoSecretsLogged();
  });

  it('本文がJSONとして壊れていると stage=token-response-shape・shapeReason=malformed_body で記録する', async () => {
    const f = fixture();
    await flowBegin(f);
    f.fetch.mockResolvedValue(new Response('not-json'));
    const flow = createAuthorizationFlow(f.deps);

    await expect(flow.complete(UID, { state: PRIVATE_STATE, code: PRIVATE_CODE }))
      .rejects.toThrow('X authorization flow failed');

    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'token-response-shape', shapeReason: 'malformed_body',
    });
    assertNoSecretsLogged();
  });

  it('トークンの保存(tokenStore.stage)が失敗すると stage=token-stage で記録する', async () => {
    const f = fixture();
    await flowBegin(f);
    f.stage.mockRejectedValue(new Error('encryption key invalid'));
    const flow = createAuthorizationFlow(f.deps);

    await expect(flow.complete(UID, { state: PRIVATE_STATE, code: PRIVATE_CODE }))
      .rejects.toThrow('X authorization flow failed');

    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'token-stage', errorClass: 'Error',
    });
    assertNoSecretsLogged();
  });

  it('成功したときは失敗の記録を一切残さない', async () => {
    const f = fixture();
    await flowBegin(f);
    const flow = createAuthorizationFlow(f.deps);

    await expect(flow.complete(UID, { state: PRIVATE_STATE, code: PRIVATE_CODE })).resolves.toEqual({
      candidateId: expect.any(String),
    });

    expect(logError).not.toHaveBeenCalled();
  });

  it('記録自体が失敗しても本処理の結果(HttpsErrorの内容)は変わらない', async () => {
    const f = fixture();
    f.start.mockRejectedValue(new Error('firestore down'));
    (logError as jest.Mock).mockImplementation(() => { throw new Error('logging backend down'); });
    const flow = createAuthorizationFlow(f.deps);

    await expect(flow.begin(UID)).rejects.toThrow('X authorization flow failed');
  });
});

describe('8-13 authorizationCallable の config 段階の記録(problem P-219)', () => {
  it('AuthorizationConfigError でも stage=config で記録したうえで failed-precondition を返す', async () => {
    const factory = jest.fn<Promise<AuthorizationFlow>, []>()
      .mockRejectedValue(new AuthorizationConfigError());

    await expect(handleAuthorizationRequest(
      callableRequest({ action: 'begin' }), factory,
    )).rejects.toMatchObject({ code: 'failed-precondition' });

    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'config', errorClass: 'AuthorizationConfigError',
    });
    assertNoSecretsLogged();
  });

  it('設定読み込み以外の想定外の失敗でも stage=config で記録したうえで internal を返す', async () => {
    const factory = jest.fn<Promise<AuthorizationFlow>, []>()
      .mockRejectedValue(new Error('unexpected admin init failure'));

    await expect(handleAuthorizationRequest(
      callableRequest({ action: 'begin' }), factory,
    )).rejects.toMatchObject({ code: 'internal' });

    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'config', errorClass: 'Error',
    });
    assertNoSecretsLogged();
  });
});

describe('8-13 logXAuthFailure / logXAuthTokenExchangeFailure 単体の記録の形', () => {
  it('Error以外(文字列)が投げられてもクラス名ではなく型名で記録する', () => {
    logXAuthFailure('token-stage', 'plain string failure');
    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'token-stage', errorClass: 'string',
    });
  });

  it('errorの code/status/reason のいずれかがあれば errorCode として記録する', () => {
    logXAuthFailure('token-stage', Object.assign(new Error('x'), { code: 'missing' }));
    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'token-stage', errorClass: 'Error', errorCode: 'missing',
    });
  });

  it('RFC6749の決まった語に一致しないOAuthのerrorは other として記録する(多重防御)', () => {
    const outcome = { kind: 'oauth_error', status: 400, error: 'not_a_real_rfc_error' } as unknown as
      Exclude<TokenOutcome, { kind: 'tokens' }>;
    logXAuthTokenExchangeFailure(outcome);
    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'token-exchange', resultKind: 'oauth_error',
      httpStatusCode: 400, oauthError: 'other',
    });
  });

  it('決まった語に一致しない shapeReason は other として記録する(多重防御)', () => {
    const outcome = {
      kind: 'unknown', reason: 'invalid_response', shapeReason: 'not_a_real_shape_reason',
    } as unknown as Exclude<TokenOutcome, { kind: 'tokens' }>;
    logXAuthTokenExchangeFailure(outcome);
    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'token-response-shape', shapeReason: 'other',
    });
  });

  it('shapeReason が無い場合も other として記録する(多重防御)', () => {
    logXAuthTokenExchangeFailure({ kind: 'unknown', reason: 'invalid_response' });
    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'token-response-shape', shapeReason: 'other',
    });
  });

  it('決まった scope 名以外の missingScopes は記録から除く(多重防御)', () => {
    const outcome = {
      kind: 'unknown', reason: 'invalid_response', shapeReason: 'insufficient_scope',
      missingScopes: ['tweet.write', 'not_a_real_scope'],
    } as unknown as Exclude<TokenOutcome, { kind: 'tokens' }>;
    logXAuthTokenExchangeFailure(outcome);
    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'token-response-shape', shapeReason: 'insufficient_scope',
      missingScopes: ['tweet.write'],
    });
  });

  it('10-3c: media は決まった scope 名として missingScopes に残す', () => {
    const outcome = {
      kind: 'unknown', reason: 'invalid_response', shapeReason: 'insufficient_scope',
      missingScopes: ['tweet.write', 'media', 'not_a_real_scope'],
    } as unknown as Exclude<TokenOutcome, { kind: 'tokens' }>;
    logXAuthTokenExchangeFailure(outcome);
    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'token-response-shape', shapeReason: 'insufficient_scope',
      missingScopes: ['tweet.write', 'media'],
    });
  });

  it('timeout も unknown として記録する', () => {
    logXAuthTokenExchangeFailure({ kind: 'unknown', reason: 'timeout' });
    expect(logError).toHaveBeenCalledWith({
      event: 'x_auth_failure', stage: 'token-exchange', resultKind: 'unknown', reason: 'timeout',
    });
  });
});

/** begin() を1回実行し、consume がそのまま使える正しい verifier を保存させておく */
async function flowBegin(f: ReturnType<typeof fixture>): Promise<void> {
  const flow = createAuthorizationFlow(f.deps);
  await flow.begin(UID);
  jest.mocked(logError).mockClear();
}
