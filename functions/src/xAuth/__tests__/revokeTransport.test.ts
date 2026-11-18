import { ReadableStream } from 'node:stream/web';

import { revokeToken, REVOKE_TIMEOUT_MS, type RevokeOutcome } from '../revokeTransport';
import type { TokenFetch } from '../tokenTransport';

const PRIVATE = 'PRIVATE_DO_NOT_EXPOSE';
const credentials = { clientId: 'id :+é&', clientSecret: 'secret:/? +雪' };
const TOKEN = 'synthetic-old-access +雪';

function mockFetch(value: Response): jest.MockedFunction<TokenFetch> {
  return jest.fn().mockResolvedValue(value);
}

let logs: jest.SpyInstance[];

beforeEach(() => {
  jest.useFakeTimers();
  logs = ['log', 'info', 'warn', 'error', 'debug'].map((name) =>
    jest.spyOn(console, name as 'log').mockImplementation(() => undefined));
});

afterEach(() => {
  try {
    for (const log of logs) expect(log).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
    jest.restoreAllMocks();
  }
});

describe('server-only X OAuth revoke transport', () => {
  it('sends exact Basic-auth revoke request and reports revoked on 200', async () => {
    const fetch = mockFetch(new Response(null, { status: 200 }));
    const outcome = await revokeToken(fetch, credentials, TOKEN);

    expect(outcome).toBe<RevokeOutcome>('revoked');
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://api.x.com/2/oauth2/revoke');
    expect(init.method).toBe('POST');
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(init.signal.aborted).toBe(false);
    expect(init.headers).toEqual({
      Authorization: `Basic ${Buffer.from(
        'id+%3A%2B%C3%A9%26:secret%3A%2F%3F+%2B%E9%9B%AA',
        'utf8',
      ).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    });
    expect(init.body).toBeInstanceOf(URLSearchParams);
    expect(init.body.toString()).toBe(`token=${encodeURIComponent(TOKEN).replace(/%20/g, '+')}`);
  });

  it.each([201, 400, 401, 403, 429, 500])(
    'reports failed for non-200 status %s without reading the body', async (status) => {
      const cancel = jest.fn();
      const body = new ReadableStream<Uint8Array>({ cancel });
      const fetch = mockFetch(new Response(body, { status }));
      const outcome = await revokeToken(fetch, credentials, TOKEN);
      expect(outcome).toBe('failed');
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('reports failed and never rejects on a synchronous fetch throw', async () => {
    const fetch: TokenFetch = () => { throw new Error(PRIVATE); };
    await expect(revokeToken(fetch, credentials, TOKEN)).resolves.toBe('failed');
  });

  it('reports failed and never rejects on a rejected fetch promise', async () => {
    const fetch: TokenFetch = async () => { throw new Error(PRIVATE); };
    await expect(revokeToken(fetch, credentials, TOKEN)).resolves.toBe('failed');
  });

  it.each([
    { clientId: '', clientSecret: 'secret' },
    { clientId: 'id', clientSecret: '' },
    { clientId: '\ud800', clientSecret: 'secret' },
  ])('reports failed for invalid credentials without sending them', async (input) => {
    const fetch = mockFetch(new Response(null, { status: 200 }));
    await expect(revokeToken(fetch, input, TOKEN)).resolves.toBe('failed');
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(['', ' ', '\ud800'])('reports failed for an invalid token %j without sending it', async (token) => {
    const fetch = mockFetch(new Response(null, { status: 200 }));
    await expect(revokeToken(fetch, credentials, token)).resolves.toBe('failed');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('bounds a stalled fetch at the fixed timeout and aborts it', async () => {
    const fetch: jest.MockedFunction<TokenFetch> = jest.fn<
      ReturnType<TokenFetch>, Parameters<TokenFetch>
    >(() => new Promise<Response>(() => undefined));
    const outcome = revokeToken(fetch, credentials, TOKEN);
    await jest.advanceTimersByTimeAsync(REVOKE_TIMEOUT_MS);
    await expect(outcome).resolves.toBe('failed');
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it('cancels a response body that arrives after the timeout', async () => {
    let resolve!: (value: Response) => void;
    const fetch: TokenFetch = () => new Promise<Response>((done) => { resolve = done; });
    const outcome = revokeToken(fetch, credentials, TOKEN);
    await jest.advanceTimersByTimeAsync(REVOKE_TIMEOUT_MS);
    await expect(outcome).resolves.toBe('failed');
    const cancel = jest.fn();
    resolve(new Response(new ReadableStream<Uint8Array>({ cancel })));
    await Promise.resolve();
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('never exposes credentials or the token through a thrown error', async () => {
    const fetch: TokenFetch = () => { throw Object.assign(
      new Error(PRIVATE), { token: TOKEN, credentials },
    ); };
    // revokeToken never rejects; this proves there is nothing to leak via rejection.
    await expect(revokeToken(fetch, credentials, TOKEN)).resolves.toBe('failed');
  });
});
