import { getFirestore } from 'firebase-admin/firestore';
import { warn } from 'firebase-functions/logger';

import { ensureAdminApp } from '../../firebaseAdmin';
import { encrypt } from '../../xAuth/crypto';
import {
  X_OAUTH_CLIENT_ID,
  X_OAUTH_CLIENT_SECRET,
  X_OAUTH_REDIRECT_URI,
  X_OAUTH_STATE_TTL_SECONDS,
  X_TOKEN_ENCRYPTION_KEY,
} from '../../xAuth/config';
import { revokeXTokens } from '../revokeXTokens';

// 8-6h / problem P-174: revoke the X credential on X's side before the server
// deletes it during account deletion. X API is mocked; no real Firebase/X.
jest.mock('firebase-functions/logger', () => ({ warn: jest.fn(), info: jest.fn() }));
jest.mock('firebase-functions/params', () => {
  const define = (name: string) => ({ name, value: jest.fn() });
  return { defineSecret: jest.fn(define), defineString: jest.fn(define), defineInt: jest.fn(define) };
});
jest.mock('../../firebaseAdmin', () => ({ ensureAdminApp: jest.fn() }));
jest.mock('firebase-admin/firestore', () => ({
  ...jest.requireActual('firebase-admin/firestore'),
  getFirestore: jest.fn(),
}));

const UID = 'revoke-xtokens-user';
const KEY = Buffer.alloc(32, 7).toString('base64');
const CLIENT_ID = 'synthetic-client';
const CLIENT_SECRET = 'synthetic-secret';
const REDIRECT = 'gokaku://x-auth/callback';
const ACCESS = 'SYNTHETIC_OLD_ACCESS_DO_NOT_LEAK';
const REFRESH = 'SYNTHETIC_OLD_REFRESH_DO_NOT_LEAK';

function envelope(): Record<string, unknown> {
  return {
    encryptedAccessToken: encrypt(ACCESS, KEY, { uid: UID, purpose: 'accessToken' }),
    encryptedRefreshToken: encrypt(REFRESH, KEY, { uid: UID, purpose: 'refreshToken' }),
  };
}

function mockDoc(data: Record<string, unknown> | undefined): { doc: jest.Mock; get: jest.Mock } {
  const get = jest.fn().mockResolvedValue({ data: () => data });
  const doc = jest.fn().mockReturnValue({ get });
  jest.mocked(getFirestore).mockReturnValue({ doc } as unknown as ReturnType<typeof getFirestore>);
  return { doc, get };
}

function basicAuth(): string {
  return `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`, 'utf8').toString('base64')}`;
}

let logs: jest.SpyInstance[];
let network: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(X_OAUTH_CLIENT_ID.value).mockReturnValue(CLIENT_ID);
  jest.mocked(X_OAUTH_CLIENT_SECRET.value).mockReturnValue(CLIENT_SECRET);
  jest.mocked(X_TOKEN_ENCRYPTION_KEY.value).mockReturnValue(KEY);
  jest.spyOn(X_OAUTH_REDIRECT_URI, 'value').mockReturnValue(REDIRECT);
  jest.spyOn(X_OAUTH_STATE_TTL_SECONDS, 'value').mockReturnValue(3600);
  logs = ['log', 'info', 'warn', 'error', 'debug'].map((name) =>
    jest.spyOn(console, name as 'log').mockImplementation(() => undefined));
  network = jest.spyOn(globalThis, 'fetch');
});

afterEach(() => {
  try {
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  } finally {
    jest.restoreAllMocks();
  }
});

it('revokes both access and refresh tokens with Basic auth, exactly once each', async () => {
  const fixture = mockDoc(envelope());
  network.mockResolvedValue(new Response(null, { status: 200 }));

  await revokeXTokens(UID);

  expect(ensureAdminApp).toHaveBeenCalled();
  expect(fixture.doc).toHaveBeenCalledWith(`xTokens/${UID}`);
  expect(network).toHaveBeenCalledTimes(2);
  const calls = network.mock.calls as [string, RequestInit & { body: URLSearchParams }][];
  for (const [url, init] of calls) {
    expect(url).toBe('https://api.x.com/2/oauth2/revoke');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe(basicAuth());
    expect((init.headers as Record<string, string>)['Content-Type'])
      .toBe('application/x-www-form-urlencoded');
  }
  const tokens = calls.map(([, init]) => (init.body as URLSearchParams).get('token')).sort();
  expect(tokens).toEqual([ACCESS, REFRESH].sort());
  expect(warn).not.toHaveBeenCalled();
});

it('does not call X and resolves when there was no previous active credential', async () => {
  mockDoc({ pendingLink: { candidateId: 'fresh' } });

  await expect(revokeXTokens(UID)).resolves.toBeUndefined();

  expect(network).not.toHaveBeenCalled();
  expect(warn).not.toHaveBeenCalled();
});

it('resolves when the xTokens document does not exist', async () => {
  mockDoc(undefined);

  await expect(revokeXTokens(UID)).resolves.toBeUndefined();

  expect(network).not.toHaveBeenCalled();
});

it.each(['network', 'status'] as const)(
  'resolves without throwing when the X revoke request fails (%s)', async (mode) => {
    mockDoc(envelope());
    if (mode === 'network') network.mockRejectedValue(new Error('synthetic network failure'));
    else network.mockResolvedValue(new Response(null, { status: 401 }));

    await expect(revokeXTokens(UID)).resolves.toBeUndefined();

    expect(network).toHaveBeenCalledTimes(2);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('x_token_revoke_failed');
  },
);

it('resolves and skips the HTTP call when X configuration secrets are unavailable', async () => {
  mockDoc(envelope());
  jest.mocked(X_OAUTH_CLIENT_ID.value).mockReturnValue('');

  await expect(revokeXTokens(UID)).resolves.toBeUndefined();

  expect(network).not.toHaveBeenCalled();
  expect(warn).not.toHaveBeenCalled();
});

it('resolves and never logs a Firestore read failure', async () => {
  jest.mocked(getFirestore).mockReturnValue({
    doc: jest.fn().mockReturnValue({ get: jest.fn().mockRejectedValue(new Error('synthetic read failure')) }),
  } as unknown as ReturnType<typeof getFirestore>);

  await expect(revokeXTokens(UID)).resolves.toBeUndefined();

  expect(network).not.toHaveBeenCalled();
  expect(warn).not.toHaveBeenCalled();
});

it('never leaks token, secret, or Authorization content through warn', async () => {
  mockDoc(envelope());
  network.mockResolvedValue(new Response(null, { status: 403 }));

  await revokeXTokens(UID);

  expect(warn).toHaveBeenCalledTimes(1);
  const serialized = JSON.stringify(jest.mocked(warn).mock.calls);
  for (const secret of [ACCESS, REFRESH, CLIENT_ID, CLIENT_SECRET, basicAuth(), KEY]) {
    expect(serialized).not.toContain(secret);
  }
});
