/**
 * Server-only HTTP transport for X's OAuth 2.0 token revocation endpoint.
 * Caller injects fetch and credentials. No persistence, retries, or policy.
 *
 * https://docs.x.com/fundamentals/authentication/oauth-2-0/user-access-token
 * ("Step 6: POST oauth2/revoke - Revoke Token", confirmed 2026-11-17): a
 * revoke request invalidates exactly one token per call (the single `token`
 * form field, either an access token or a refresh token). The documented
 * confidential-client example sends `Authorization: Basic <clientId:clientSecret>`
 * and `token` only (no client_id field, no token_type_hint field). The page
 * does not document a refresh-token revoke cascading to its paired access
 * token, so a caller that must revoke both sides of a credential issues two
 * independent calls (see revokeCredential.ts).
 */
import type { TokenCredentials, TokenFetch } from './tokenTransport';
import { basicAuthorizationHeader } from './tokenTransport';

const REVOKE_ENDPOINT = 'https://api.x.com/2/oauth2/revoke';
export const REVOKE_TIMEOUT_MS = 10_000;

export type RevokeOutcome = 'revoked' | 'failed';

function requireText(value: unknown): asserts value is string {
  if (!(
    typeof value === 'string' && value.trim().length > 0 &&
    Buffer.from(value, 'utf8').toString('utf8') === value
  )) {
    throw new Error('X revoke request failed');
  }
}

/** Cleanup must neither leak a raw error nor extend the request deadline. */
function discard(operation: () => Promise<unknown>): void {
  try {
    void operation().catch(() => undefined);
  } catch {
    // Cleanup errors are intentionally discarded.
  }
}

/**
 * One best-effort HTTP attempt to revoke a single token. Never rejects: any
 * failure (validation, network, non-200, timeout) classifies as 'failed' so
 * the caller's own best-effort policy decides what happens next.
 */
export async function revokeToken(
  fetch: TokenFetch,
  credentials: TokenCredentials,
  token: string,
): Promise<RevokeOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const controller = new AbortController();
  let completed = false;
  try {
    requireText(token);
    const authorization = basicAuthorizationHeader(credentials);
    const body = new URLSearchParams({ token });

    const deadline = new Promise<RevokeOutcome>((resolve) => {
      timer = setTimeout(() => {
        resolve('failed');
        controller.abort();
      }, REVOKE_TIMEOUT_MS);
    });
    const operation = async (): Promise<RevokeOutcome> => {
      const response = await fetch(REVOKE_ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: authorization,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body,
        redirect: 'error',
        signal: controller.signal,
      });
      // Cancel the body before the abort check: a response that only arrives
      // after the timeout must still release its stream, not just a response
      // that arrives in time.
      const lateBody = response.body;
      if (lateBody) discard(() => lateBody.cancel());
      if (controller.signal.aborted) return 'failed';
      const outcome: RevokeOutcome = response.status === 200 ? 'revoked' : 'failed';
      completed = true;
      return outcome;
    };

    return await Promise.race([operation(), deadline]);
  } catch {
    // Never return the provider response, request, original error, or cause.
    return 'failed';
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (!completed) controller.abort();
  }
}
