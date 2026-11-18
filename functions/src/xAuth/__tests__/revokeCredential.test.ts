import { warn } from 'firebase-functions/logger';

import { encrypt } from '../crypto';
import { revokeReplacedCredential } from '../revokeCredential';
import type { TokenFetch } from '../tokenTransport';

jest.mock('firebase-functions/logger', () => ({ warn: jest.fn() }));

const UID = 'revoke-credential-user';
const KEY = Buffer.alloc(32, 3).toString('base64');
const ACCESS = 'SYNTHETIC_OLD_ACCESS';
const REFRESH = 'SYNTHETIC_OLD_REFRESH';
const SECRET = 'SYNTHETIC_CLIENT_SECRET';
const credentials = { clientId: 'synthetic-client', clientSecret: SECRET };

function envelope() {
  return {
    encryptedAccessToken: encrypt(ACCESS, KEY, { uid: UID, purpose: 'accessToken' }),
    encryptedRefreshToken: encrypt(REFRESH, KEY, { uid: UID, purpose: 'refreshToken' }),
  };
}

let logs: jest.SpyInstance[];

beforeEach(() => {
  jest.mocked(warn).mockReset();
  logs = ['log', 'info', 'warn', 'error', 'debug'].map((name) =>
    jest.spyOn(console, name as 'log').mockImplementation(() => undefined));
});

afterEach(() => {
  try {
    for (const log of logs) expect(log).not.toHaveBeenCalled();
  } finally {
    jest.restoreAllMocks();
  }
});

it('revokes the decrypted access and refresh tokens independently, both succeeding', async () => {
  const fetch = jest.fn<ReturnType<TokenFetch>, Parameters<TokenFetch>>()
    .mockResolvedValue(new Response(null, { status: 200 }));
  await revokeReplacedCredential(UID, envelope(), { fetch, credentials, encryptionKey: KEY });

  expect(fetch).toHaveBeenCalledTimes(2);
  const tokens = fetch.mock.calls
    .map(([, init]) => (init.body as URLSearchParams).get('token'))
    .sort();
  expect(tokens).toEqual([ACCESS, REFRESH].sort());
  expect(warn).not.toHaveBeenCalled();
});

it('warns with a fixed event and resolves when one token revoke fails', async () => {
  const fetch = jest.fn<ReturnType<TokenFetch>, Parameters<TokenFetch>>()
    .mockImplementation(async (_url, init) => new Response(
      null, { status: (init.body as URLSearchParams).get('token') === ACCESS ? 200 : 401 },
    ));
  await revokeReplacedCredential(UID, envelope(), { fetch, credentials, encryptionKey: KEY });

  expect(fetch).toHaveBeenCalledTimes(2);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith('x_token_revoke_failed');
});

it('warns and resolves when the HTTP call rejects for both tokens', async () => {
  const fetch = jest.fn<ReturnType<TokenFetch>, Parameters<TokenFetch>>()
    .mockRejectedValue(new Error('synthetic network failure'));
  await expect(
    revokeReplacedCredential(UID, envelope(), { fetch, credentials, encryptionKey: KEY }),
  ).resolves.toBeUndefined();

  expect(warn).toHaveBeenCalledTimes(1);
});

it('warns and resolves without HTTP when decryption fails (wrong key)', async () => {
  const fetch = jest.fn<ReturnType<TokenFetch>, Parameters<TokenFetch>>();
  await expect(revokeReplacedCredential(UID, envelope(), {
    fetch, credentials, encryptionKey: Buffer.alloc(32, 9).toString('base64'),
  })).resolves.toBeUndefined();

  expect(fetch).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn).toHaveBeenCalledWith('x_token_revoke_failed');
});

it('warns and resolves without HTTP for a malformed envelope', async () => {
  const fetch = jest.fn<ReturnType<TokenFetch>, Parameters<TokenFetch>>();
  await expect(revokeReplacedCredential(
    UID,
    { encryptedAccessToken: 'broken', encryptedRefreshToken: 'broken' },
    { fetch, credentials, encryptionKey: KEY },
  )).resolves.toBeUndefined();

  expect(fetch).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalledTimes(1);
});

it('resolves even when the logger itself throws', async () => {
  jest.mocked(warn).mockImplementation(() => { throw new Error('logger failure'); });
  const fetch = jest.fn<ReturnType<TokenFetch>, Parameters<TokenFetch>>()
    .mockResolvedValue(new Response(null, { status: 500 }));
  await expect(
    revokeReplacedCredential(UID, envelope(), { fetch, credentials, encryptionKey: KEY }),
  ).resolves.toBeUndefined();
  expect(warn).toHaveBeenCalledTimes(1);
});

it('never leaks tokens, keys, or secrets through the logger', async () => {
  const fetch = jest.fn<ReturnType<TokenFetch>, Parameters<TokenFetch>>()
    .mockResolvedValue(new Response(null, { status: 500 }));
  await revokeReplacedCredential(UID, envelope(), { fetch, credentials, encryptionKey: KEY });

  const serialized = JSON.stringify(jest.mocked(warn).mock.calls);
  for (const secret of [ACCESS, REFRESH, SECRET, KEY]) {
    expect(serialized).not.toContain(secret);
  }
});
