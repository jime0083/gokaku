import { ReadableStream } from 'node:stream/web';
import {
  MEDIA_APPEND_CHUNK_BYTES,
  MEDIA_CATEGORY,
  MEDIA_RESPONSE_MAX_BYTES,
  MEDIA_STEP_TIMEOUT_MS,
  MEDIA_TYPE,
  MEDIA_UPLOAD_MAX_BYTES,
  requestMediaUpload,
} from '../mediaTransport';

type MediaFetch = Parameters<typeof requestMediaUpload>[0];
type FetchResponse = Awaited<ReturnType<MediaFetch>>;

const INITIALIZE_ENDPOINT = 'https://api.x.com/2/media/upload/initialize';
const appendEndpoint = (id: string) => `https://api.x.com/2/media/upload/${id}/append`;
const finalizeEndpoint = (id: string) => `https://api.x.com/2/media/upload/${id}/finalize`;

const PRIVATE = 'PRIVATE_DO_NOT_EXPOSE';
const ACCESS_TOKEN = 'SERVER_DECRYPTED_TEST_ACCESS_TOKEN';
const MEDIA_ID = '1880028106020515840';
const SMALL_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
const FAILURE = 'X media upload request failed';

function response(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status });
}

function initResponse(id: string = MEDIA_ID): Response {
  return response({ data: { id, media_key: `13_${id}`, expires_after_secs: 86400 } });
}

function appendResponse(): Response {
  return response({ data: { expires_at: 1234567890 } });
}

function finalizeResponse(id: string = MEDIA_ID): Response {
  return response({ data: { id, media_key: `13_${id}`, size: 8, expires_after_secs: 86400 } });
}

function queueFetch(...responses: FetchResponse[]): jest.MockedFunction<MediaFetch> {
  const fetch = jest.fn<ReturnType<MediaFetch>, Parameters<MediaFetch>>();
  for (const value of responses) fetch.mockResolvedValueOnce(value);
  return fetch;
}

function assertSafe(value: unknown): void {
  const serialized = JSON.stringify(value);
  expect(serialized).not.toContain(PRIVATE);
  expect(serialized).not.toContain(ACCESS_TOKEN);
}

async function expectInputFailure(operation: Promise<unknown>): Promise<void> {
  let caught: unknown;
  try {
    await operation;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(Error);
  const error = caught as Error;
  expect(error.message).toBe(FAILURE);
  expect(Object.getOwnPropertyNames(error).sort()).toEqual(['message', 'stack']);
  expect(error.stack).not.toContain(PRIVATE);
  expect(error.stack).not.toContain(ACCESS_TOKEN);
}

let logs: jest.SpyInstance[];
let globalFetch: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  logs = ['log', 'info', 'warn', 'error', 'debug'].map((name) =>
    jest.spyOn(console, name as 'log').mockImplementation(() => undefined),
  );
  globalFetch = jest.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('Unexpected global fetch');
  });
});

afterEach(() => {
  try {
    for (const log of logs) expect(log).not.toHaveBeenCalled();
    expect(globalFetch).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.clearAllTimers();
    jest.useRealTimers();
    jest.restoreAllMocks();
  }
});

describe('server-only X chunked media upload transport (10-3d)', () => {
  it('sends initialize, one append chunk, then finalize, and returns only the media id', async () => {
    const fetch = queueFetch(
      initResponse(),
      appendResponse(),
      finalizeResponse(),
    );
    const result = await requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES);
    expect(result).toEqual({ kind: 'uploaded', mediaId: MEDIA_ID });
    assertSafe(result);
    expect(fetch).toHaveBeenCalledTimes(3);

    const [initUrl, initInit] = fetch.mock.calls[0];
    expect(initUrl).toBe(INITIALIZE_ENDPOINT);
    expect(initInit).toEqual({
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ACCESS_TOKEN}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        media_type: MEDIA_TYPE,
        media_category: MEDIA_CATEGORY,
        total_bytes: SMALL_BYTES.length,
      }),
      redirect: 'error',
      signal: expect.any(AbortSignal),
    });
    expect(MEDIA_TYPE).toBe('image/png');
    expect(MEDIA_CATEGORY).toBe('tweet_image');

    const [appendUrl, appendInit] = fetch.mock.calls[1];
    expect(appendUrl).toBe(appendEndpoint(MEDIA_ID));
    expect(appendInit).toEqual({
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ACCESS_TOKEN}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ media: SMALL_BYTES.toString('base64'), segment_index: 0 }),
      redirect: 'error',
      signal: expect.any(AbortSignal),
    });

    const [finalizeUrl, finalizeInit] = fetch.mock.calls[2];
    expect(finalizeUrl).toBe(finalizeEndpoint(MEDIA_ID));
    expect(finalizeInit).toEqual({
      method: 'POST',
      headers: {
        Authorization: `Bearer ${ACCESS_TOKEN}`,
        Accept: 'application/json',
      },
      redirect: 'error',
      signal: expect.any(AbortSignal),
    });
    expect(Object.prototype.hasOwnProperty.call(finalizeInit, 'body')).toBe(false);
  });

  it('splits bytes larger than one chunk into multiple increasing-index append calls', async () => {
    const bytes = Buffer.alloc(MEDIA_APPEND_CHUNK_BYTES + 10, 7);
    const fetch = queueFetch(initResponse(), appendResponse(), appendResponse(), finalizeResponse());
    const result = await requestMediaUpload(fetch, ACCESS_TOKEN, bytes);
    expect(result).toEqual({ kind: 'uploaded', mediaId: MEDIA_ID });
    expect(fetch).toHaveBeenCalledTimes(4);

    const firstAppendBody = JSON.parse(fetch.mock.calls[1][1].body as string);
    const secondAppendBody = JSON.parse(fetch.mock.calls[2][1].body as string);
    expect(firstAppendBody.segment_index).toBe(0);
    expect(secondAppendBody.segment_index).toBe(1);
    const decodedFirst = Buffer.from(firstAppendBody.media, 'base64');
    const decodedSecond = Buffer.from(secondAppendBody.media, 'base64');
    expect(decodedFirst.length).toBe(MEDIA_APPEND_CHUNK_BYTES);
    expect(decodedSecond.length).toBe(10);
    // .equals (native Buffer comparison) avoids Jest's slow element-by-element
    // deep equality for multi-megabyte buffers.
    expect(Buffer.concat([decodedFirst, decodedSecond]).equals(bytes)).toBe(true);
  });

  it('rejects invalid tokens with a fixed Error before any fetch', async () => {
    for (const token of [undefined, null, 1, '', ' ', '\t', '\n', 'x\r\nheader', '\u0000', '雪', '\ud800']) {
      const fetch = queueFetch(initResponse());
      await expectInputFailure(requestMediaUpload(fetch, token as string, SMALL_BYTES));
      expect(fetch).not.toHaveBeenCalled();
    }
  });

  it('rejects non-Buffer, empty, or over-cap bytes with a fixed Error before any fetch', async () => {
    const oversized = Buffer.alloc(MEDIA_UPLOAD_MAX_BYTES + 1);
    for (const bytes of [undefined, null, '', PRIVATE, 1, [], {}, Buffer.alloc(0), oversized]) {
      const fetch = queueFetch(initResponse());
      await expectInputFailure(requestMediaUpload(fetch, ACCESS_TOKEN, bytes as Buffer));
      expect(fetch).not.toHaveBeenCalled();
    }
  });

  it('accepts exactly the 5 MB tweet_image cap', async () => {
    const bytes = Buffer.alloc(MEDIA_UPLOAD_MAX_BYTES, 9);
    const chunkCount = Math.ceil(bytes.length / MEDIA_APPEND_CHUNK_BYTES);
    const fetch = queueFetch(
      initResponse(),
      ...Array.from({ length: chunkCount }, () => appendResponse()),
      finalizeResponse(),
    );
    expect(await requestMediaUpload(fetch, ACCESS_TOKEN, bytes)).toEqual({
      kind: 'uploaded',
      mediaId: MEDIA_ID,
    });
    expect(fetch).toHaveBeenCalledTimes(2 + chunkCount);
  });

  it('stops at the failing step and does not call fetch again when initialize fails', async () => {
    for (const status of [401, 403, 429, 500]) {
      const fetch = queueFetch({ status, body: null, headers: new Headers() });
      const result = await requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES);
      expect(result).toEqual({ kind: 'http_error', step: 'initialize', status });
      assertSafe(result);
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });

  it('stops at append on a non-200 status without calling finalize', async () => {
    const fetch = queueFetch(initResponse(), { status: 403, body: null, headers: new Headers() });
    const result = await requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES);
    expect(result).toEqual({ kind: 'http_error', step: 'append', status: 403 });
    assertSafe(result);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('stops at finalize on a non-200 status after a successful append', async () => {
    const fetch = queueFetch(
      initResponse(),
      appendResponse(),
      { status: 500, body: null, headers: new Headers() },
    );
    const result = await requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES);
    expect(result).toEqual({ kind: 'http_error', step: 'finalize', status: 500 });
    assertSafe(result);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('carries a valid Retry-After from any step without scheduling retries', async () => {
    const fetch = queueFetch({
      status: 429,
      body: null,
      headers: new Headers({ 'Retry-After': '60' }),
    });
    const result = await requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES);
    expect(result).toEqual({ kind: 'http_error', step: 'initialize', status: 429, retryAfterSeconds: 60 });
    expect(jest.getTimerCount()).toBe(0);
  });

  it('omits invalid Retry-After rather than rounding, clamping, or parsing HTTP dates', async () => {
    for (const value of ['', '-1', '1.5', 'Infinity', PRIVATE]) {
      const fetch = queueFetch({ status: 503, body: null, headers: new Headers({ 'Retry-After': value }) });
      const result = await requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES);
      expect(result).toEqual({ kind: 'http_error', step: 'initialize', status: 503 });
      expect(Object.prototype.hasOwnProperty.call(result, 'retryAfterSeconds')).toBe(false);
      assertSafe(result);
    }
  });

  it('sanitizes synchronous and asynchronous fetch failures per step as network unknown', async () => {
    const synchronous: MediaFetch = () => { throw new Error(`${PRIVATE}${ACCESS_TOKEN}`); };
    const asynchronous: MediaFetch = async () => { throw new Error(`${PRIVATE}${ACCESS_TOKEN}`); };
    for (const implementation of [synchronous, asynchronous]) {
      const fetch = jest.fn<ReturnType<MediaFetch>, Parameters<MediaFetch>>(implementation);
      const result = await requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES);
      expect(result).toEqual({ kind: 'unknown', step: 'initialize', reason: 'network' });
      assertSafe(result);
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });

  it('returns invalid_response unknown for missing bodies, bad JSON, or malformed envelopes at each step', async () => {
    for (const value of [
      new Response(null, { status: 200 }),
      new Response('{"data":', { status: 200 }),
      ...[null, [], PRIVATE, 1, {}, { data: null }, { data: {} }, { data: { id: '' } },
        { data: { id: 'not-digits' } }, { data: { id: ACCESS_TOKEN } }].map((payload) => response(payload)),
    ]) {
      const fetch = queueFetch(value);
      const result = await requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES);
      expect(result).toEqual({ kind: 'unknown', step: 'initialize', reason: 'invalid_response' });
      assertSafe(result);
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });

  it('treats a finalize response with a non-succeeded processing_info as invalid rather than guessing', async () => {
    for (const processingInfo of [
      { state: 'pending', check_after_secs: 1 },
      { state: 'in_progress', check_after_secs: 1 },
      { state: 'failed' },
      {},
      PRIVATE,
    ]) {
      const fetch = queueFetch(
        initResponse(),
        appendResponse(),
        response({ data: { id: MEDIA_ID, processing_info: processingInfo } }),
      );
      const result = await requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES);
      expect(result).toEqual({ kind: 'unknown', step: 'finalize', reason: 'invalid_response' });
      assertSafe(result);
      expect(fetch).toHaveBeenCalledTimes(3);
    }
  });

  it('accepts a finalize response with processing_info only when the state is succeeded', async () => {
    const fetch = queueFetch(
      initResponse(),
      appendResponse(),
      response({ data: { id: MEDIA_ID, processing_info: { state: 'succeeded' } } }),
    );
    expect(await requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES)).toEqual({
      kind: 'uploaded',
      mediaId: MEDIA_ID,
    });
  });

  it('rejects oversized single and accumulated response chunks at the failing step', async () => {
    for (const mode of ['single', 'streamed'] as const) {
      const cancel = jest.fn();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          if (mode === 'single') {
            controller.enqueue(new Uint8Array(MEDIA_RESPONSE_MAX_BYTES + 1));
          } else {
            controller.enqueue(new Uint8Array(MEDIA_RESPONSE_MAX_BYTES));
            controller.enqueue(Uint8Array.of(1));
          }
        },
        cancel,
      });
      const fetch = queueFetch(new Response(body, { status: 200 }));
      const result = await requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES);
      expect(result).toEqual({ kind: 'unknown', step: 'initialize', reason: 'invalid_response' });
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(body.locked).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });

  it('settles each step at exactly its own timeout even when fetch ignores abort, without retrying', async () => {
    const fetch: jest.MockedFunction<MediaFetch> = jest.fn<
      ReturnType<MediaFetch>, Parameters<MediaFetch>
    >(() => new Promise<FetchResponse>(() => undefined));
    let settled = false;
    const result = requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES).then((value) => {
      settled = true;
      return value;
    });
    await jest.advanceTimersByTimeAsync(MEDIA_STEP_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(await result).toEqual({ kind: 'unknown', step: 'initialize', reason: 'timeout' });
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    await jest.advanceTimersByTimeAsync(MEDIA_STEP_TIMEOUT_MS * 3);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('times out the append step independently after a successful initialize', async () => {
    const fetch = jest.fn<ReturnType<MediaFetch>, Parameters<MediaFetch>>()
      .mockResolvedValueOnce(initResponse())
      .mockImplementationOnce(() => new Promise<FetchResponse>(() => undefined));
    const result = requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES);
    await jest.advanceTimersByTimeAsync(MEDIA_STEP_TIMEOUT_MS);
    expect(await result).toEqual({ kind: 'unknown', step: 'append', reason: 'timeout' });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('times out the finalize step independently after successful initialize and append', async () => {
    const fetch = jest.fn<ReturnType<MediaFetch>, Parameters<MediaFetch>>()
      .mockResolvedValueOnce(initResponse())
      .mockResolvedValueOnce(appendResponse())
      .mockImplementationOnce(() => new Promise<FetchResponse>(() => undefined));
    const result = requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES);
    await jest.advanceTimersByTimeAsync(MEDIA_STEP_TIMEOUT_MS);
    expect(await result).toEqual({ kind: 'unknown', step: 'finalize', reason: 'timeout' });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('discards late response bodies after timeout, including rejected cleanup', async () => {
    for (const cleanup of ['resolve', 'reject', 'throw'] as const) {
      let resolve!: (value: FetchResponse) => void;
      const fetch: jest.MockedFunction<MediaFetch> = jest.fn<
        ReturnType<MediaFetch>, Parameters<MediaFetch>
      >(() => new Promise<FetchResponse>((done) => { resolve = done; }));
      const result = requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES);
      await jest.advanceTimersByTimeAsync(MEDIA_STEP_TIMEOUT_MS);
      expect(await result).toEqual({ kind: 'unknown', step: 'initialize', reason: 'timeout' });
      const cancel = jest.fn(() => {
        if (cleanup === 'throw') throw new Error(PRIVATE);
        return cleanup === 'reject' ? Promise.reject(new Error(PRIVATE)) : Promise.resolve();
      });
      const getReader = jest.fn();
      resolve({ status: 200, headers: new Headers(), body: { cancel, getReader } as unknown as Response['body'] });
      await jest.advanceTimersByTimeAsync(0);
      expect(cancel).toHaveBeenCalledTimes(1);
      expect(getReader).not.toHaveBeenCalled();
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });

  it('returns network unknown on a body communication failure and releases the reader', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.error(new Error(`${PRIVATE}${ACCESS_TOKEN}`)); },
    });
    const fetch = queueFetch(new Response(body, { status: 200 }));
    const result = await requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES);
    expect(result).toEqual({ kind: 'unknown', step: 'initialize', reason: 'network' });
    expect(body.locked).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not let cancel or releaseLock failures replace the sanitized result', async () => {
    const read = jest.fn().mockResolvedValueOnce({
      done: false,
      value: Buffer.from(PRIVATE),
    }).mockResolvedValue({ done: true, value: undefined });
    const cancel = jest.fn(() => { throw new Error(`${PRIVATE}${ACCESS_TOKEN}`); });
    const releaseLock = jest.fn(() => { throw new Error(`${PRIVATE}${ACCESS_TOKEN}`); });
    const getReader = jest.fn(() => ({ read, cancel, releaseLock }));
    const fetch = queueFetch({
      status: 200,
      headers: new Headers(),
      body: { getReader, cancel } as unknown as Response['body'],
    });
    const result = await requestMediaUpload(fetch, ACCESS_TOKEN, SMALL_BYTES);
    expect(result).toEqual({ kind: 'unknown', step: 'initialize', reason: 'invalid_response' });
    assertSafe(result);
    expect(releaseLock).toHaveBeenCalledTimes(1);
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
