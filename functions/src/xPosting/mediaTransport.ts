/**
 * Server-only, single-attempt media upload HTTP transport (X API v2 chunked
 * media upload: initialize → append → finalize). The caller supplies fetch
 * and a user access token. Results carry no retry or application policy;
 * on any failure the caller posts without an image (10-3e).
 *
 * 10-3x: 10-3(画像付き投稿)は 2026-12-25 ユーザー決定で却下。10-3e(この部品を投稿の流れに
 * つなぐタスク)は取り込まれておらず、この部品はどこからも呼ばれていない。コードは残す方針。
 *
 * media_type is fixed to image/png and media_category to tweet_image
 * (requirements 12章 10-3. the only media this app ever uploads).
 *
 * Endpoints and response shapes: https://docs.x.com/x-api/media/quickstart/media-upload-chunked
 * (initialize/append/finalize responses, 200 on success, processing_info only
 * for video). Per-segment JSON body guidance (keep each chunk <= 4 MB raw
 * because base64 adds about a third): same page, "Step 2: Upload chunks".
 * tweet_image's 5 MB cap: https://docs.x.com/x-api/media/introduction
 */
import type { ReadableStreamDefaultReader } from 'node:stream/web';
import { TextDecoder } from 'node:util';

const INITIALIZE_ENDPOINT = 'https://api.x.com/2/media/upload/initialize';
const appendEndpoint = (mediaId: string): string =>
  `https://api.x.com/2/media/upload/${mediaId}/append`;
const finalizeEndpoint = (mediaId: string): string =>
  `https://api.x.com/2/media/upload/${mediaId}/finalize`;

const FAILURE = 'X media upload request failed';

/** image (tweet_image / dm_image) cap per the X API media size limits. */
export const MEDIA_UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
/** Per-append-chunk raw-byte cap for a JSON body (docs: keep <= 4 MB raw). */
export const MEDIA_APPEND_CHUNK_BYTES = 4 * 1024 * 1024;

export const MEDIA_TYPE = 'image/png';
export const MEDIA_CATEGORY = 'tweet_image';

export const MEDIA_STEP_TIMEOUT_MS = 10_000;
export const MEDIA_RESPONSE_MAX_BYTES = 64 * 1024;

export type MediaUploadStep = 'initialize' | 'append' | 'finalize';

export interface MediaRequestInit {
  readonly method: 'POST';
  readonly headers: Record<string, string>;
  readonly body?: string;
  readonly redirect: 'error';
  readonly signal: AbortSignal;
}

export type MediaFetchResponse = Pick<Response, 'status' | 'body' | 'headers'>;

export type MediaFetch = (
  url: string,
  init: MediaRequestInit,
) => Promise<MediaFetchResponse>;

export type MediaUploadResult =
  | { readonly kind: 'uploaded'; readonly mediaId: string }
  | {
      readonly kind: 'http_error';
      readonly step: MediaUploadStep;
      readonly status: number;
      readonly retryAfterSeconds?: number;
    }
  | {
      readonly kind: 'unknown';
      readonly step: MediaUploadStep;
      readonly reason: 'network' | 'timeout' | 'invalid_response';
    };

type StepFailure =
  | { readonly kind: 'http_error'; readonly status: number; readonly retryAfterSeconds?: number }
  | { readonly kind: 'unknown'; readonly reason: 'network' | 'timeout' | 'invalid_response' };

type StepOutcome<T> = { readonly kind: 'ok'; readonly value: T } | StepFailure;

function requireValue(condition: boolean): asserts condition {
  if (!condition) throw new Error(FAILURE);
}

function requireObject(value: unknown): asserts value is Record<string, unknown> {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value));
}

function requireDigits(value: unknown): asserts value is string {
  requireValue(typeof value === 'string' && value.length > 0 && !/[^0-9]/.test(value));
}

/** Validate inputs before entering the transport error boundary (same policy as postTransport). */
function validateInputs(accessToken: string, bytes: Buffer): void {
  try {
    requireValue(
      typeof accessToken === 'string' &&
        accessToken.length > 0 &&
        Array.from(accessToken).every((character) => {
          const code = character.charCodeAt(0);
          return code >= 0x21 && code <= 0x7e;
        }),
    );
    requireValue(Buffer.isBuffer(bytes) && bytes.length > 0 && bytes.length <= MEDIA_UPLOAD_MAX_BYTES);
  } catch {
    // Input errors remain Errors, without raw values or an original cause.
    throw new Error(FAILURE);
  }
}

function* splitIntoChunks(
  bytes: Buffer,
  chunkSize: number,
): Generator<{ readonly index: number; readonly bytes: Buffer }> {
  let index = 0;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    yield { index, bytes: bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)) };
    index += 1;
  }
}

function parseInitializeResponse(value: unknown): string {
  requireObject(value);
  const data = value.data;
  requireObject(data);
  requireDigits(data.id);
  return data.id;
}

/** Append's response body carries no fields this transport needs; only its shape is checked. */
function parseAppendResponse(value: unknown): true {
  requireObject(value);
  if (Object.prototype.hasOwnProperty.call(value, 'data') && value.data !== undefined) {
    requireObject(value.data);
  }
  return true;
}

/**
 * processing_info is documented for video; images are ready once finalize
 * returns. If a response unexpectedly carries processing_info, this treats
 * anything other than "succeeded" as invalid rather than guessing a polling
 * behavior that is undocumented for images.
 */
function parseFinalizeResponse(value: unknown): string {
  requireObject(value);
  const data = value.data;
  requireObject(data);
  requireDigits(data.id);
  const processingInfo = data.processing_info;
  if (processingInfo !== undefined) {
    requireObject(processingInfo);
    requireValue(processingInfo.state === 'succeeded');
  }
  return data.id;
}

/** Invalid or unavailable metadata must not change the HTTP status result. */
function retryAfterSeconds(response: MediaFetchResponse): number | undefined {
  try {
    const value: unknown = response.headers?.get?.('Retry-After');
    if (typeof value !== 'string' || value.length === 0 || /[^0-9]/.test(value)) {
      return undefined;
    }
    const seconds = Number(value);
    return Number.isSafeInteger(seconds) && seconds >= 0 ? seconds : undefined;
  } catch {
    return undefined;
  }
}

/** Cleanup must neither leak an error nor extend the request deadline. */
function discard(operation: () => Promise<unknown>): void {
  try {
    void operation().catch(() => undefined);
  } catch {
    // Cleanup errors are intentionally discarded.
  }
}

/**
 * One deadline covers fetch and all reads for a single step, including
 * injected operations that ignore AbortSignal. Cleanup is never awaited.
 * Mirrors postTransport.ts's requestPost, parameterized per upload step.
 */
async function performStep<T>(
  fetch: MediaFetch,
  url: string,
  accessToken: string,
  body: string | undefined,
  parse: (value: unknown) => T,
): Promise<StepOutcome<T>> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let completed = false;
  let timedOut = false;
  let failureReason: 'network' | 'invalid_response' = 'invalid_response';

  try {
    const deadline = new Promise<StepOutcome<T>>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        resolve({ kind: 'unknown', reason: 'timeout' });
        controller.abort();
      }, MEDIA_STEP_TIMEOUT_MS);
    });

    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const operation = async (): Promise<StepOutcome<T>> => {
      failureReason = 'network';
      const response = await fetch(url, {
        method: 'POST',
        headers,
        ...(body !== undefined ? { body } : {}),
        redirect: 'error',
        signal: controller.signal,
      });
      failureReason = 'invalid_response';
      if (timedOut) {
        const lateBody = response.body;
        if (lateBody) discard(() => lateBody.cancel());
        return { kind: 'unknown', reason: 'timeout' };
      }

      const status = response.status;
      requireValue(Number.isInteger(status) && status >= 100 && status <= 599);
      if (status !== 200) {
        const errorBody = response.body;
        if (errorBody) discard(() => errorBody.cancel());
        const seconds = retryAfterSeconds(response);
        return seconds === undefined
          ? { kind: 'http_error', status }
          : { kind: 'http_error', status, retryAfterSeconds: seconds };
      }

      reader = response.body?.getReader();
      requireValue(reader !== undefined);
      const chunks: Uint8Array[] = [];
      let size = 0;
      while (true) {
        failureReason = 'network';
        const chunk = await reader.read();
        failureReason = 'invalid_response';
        if (timedOut) return { kind: 'unknown', reason: 'timeout' };
        if (chunk.done) break;
        requireValue(chunk.value instanceof Uint8Array);
        size += chunk.value.byteLength;
        requireValue(size <= MEDIA_RESPONSE_MAX_BYTES);
        chunks.push(chunk.value);
      }
      const text = new TextDecoder('utf-8', { fatal: true }).decode(
        Buffer.concat(chunks, size),
      );
      return { kind: 'ok', value: parse(JSON.parse(text) as unknown) };
    };

    const result = await Promise.race([operation(), deadline]);
    completed = result.kind !== 'unknown';
    return result;
  } catch {
    // Never expose the provider body, token, original error, or cause.
    return { kind: 'unknown', reason: timedOut ? 'timeout' : failureReason };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (!completed) controller.abort();
    const activeReader = reader;
    if (activeReader) {
      if (!completed) discard(() => activeReader.cancel());
      try {
        activeReader.releaseLock();
      } catch {
        // Cleanup cannot replace the sanitized result.
      }
    }
  }
}

function withStep(failure: StepFailure, step: MediaUploadStep): MediaUploadResult {
  if (failure.kind === 'http_error') {
    return failure.retryAfterSeconds === undefined
      ? { kind: 'http_error', step, status: failure.status }
      : { kind: 'http_error', step, status: failure.status, retryAfterSeconds: failure.retryAfterSeconds };
  }
  return { kind: 'unknown', step, reason: failure.reason };
}

/**
 * Uploads `bytes` as a tweet_image via initialize → append (one or more
 * JSON-body chunks) → finalize, and returns the resulting media_id. Throws
 * only for malformed local inputs (programming error); any failure that
 * happens while talking to X is returned as a MediaUploadResult, never
 * thrown, so the caller can always fall back to posting without an image.
 */
export async function requestMediaUpload(
  fetch: MediaFetch,
  accessToken: string,
  bytes: Buffer,
): Promise<MediaUploadResult> {
  validateInputs(accessToken, bytes);

  const initializeOutcome = await performStep(
    fetch,
    INITIALIZE_ENDPOINT,
    accessToken,
    JSON.stringify({
      media_type: MEDIA_TYPE,
      media_category: MEDIA_CATEGORY,
      total_bytes: bytes.length,
    }),
    parseInitializeResponse,
  );
  if (initializeOutcome.kind !== 'ok') return withStep(initializeOutcome, 'initialize');
  const mediaId = initializeOutcome.value;

  for (const chunk of splitIntoChunks(bytes, MEDIA_APPEND_CHUNK_BYTES)) {
    const appendOutcome = await performStep(
      fetch,
      appendEndpoint(mediaId),
      accessToken,
      JSON.stringify({
        media: chunk.bytes.toString('base64'),
        segment_index: chunk.index,
      }),
      parseAppendResponse,
    );
    if (appendOutcome.kind !== 'ok') return withStep(appendOutcome, 'append');
  }

  const finalizeOutcome = await performStep(
    fetch,
    finalizeEndpoint(mediaId),
    accessToken,
    undefined,
    parseFinalizeResponse,
  );
  if (finalizeOutcome.kind !== 'ok') return withStep(finalizeOutcome, 'finalize');
  return { kind: 'uploaded', mediaId: finalizeOutcome.value };
}
